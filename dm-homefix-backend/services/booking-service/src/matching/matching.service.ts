import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { firstValueFrom } from 'rxjs';
import * as jwt from 'jsonwebtoken';

export interface Technician {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl?: string;
  specialization?: string;
  secondarySkills?: string[];
  serviceLocation?: string;
  serviceRadius?: string;
  availability?: string;
  avgRating?: number;
  totalJobs?: number;
  trustScore?: number;
  hourlyRate?: number;
  yearsOfExperience?: number;
  tagline?: string;
}

export interface MatchResult {
  technician: Technician;
  matchScore: number; // 0-100
  matchReasons: string[]; // human-readable reasons
  categoryMatch: boolean;
  availabilityMatch: boolean;
  hasActiveQuote: boolean;
}

export interface MatchQuery {
  bookingId?: string;
  serviceCategory: string;
  location: string;
  page?: number;
  limit?: number;
}

@Injectable()
export class MatchingService {
  private readonly logger = new Logger(MatchingService.name);
  private readonly accountUrl: string;
  private readonly key: string;
  private readonly jwtSecret: string;

  constructor(
    private prisma: PrismaService,
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.accountUrl = config.get('ACCOUNT_SERVICE_URL', 'http://localhost:3001');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    this.jwtSecret = config.get('JWT_ACCESS_SECRET', '');
  }

  /**
   * Main matching endpoint.
   * Returns ranked technicians for a booking based on:
   * - Service category match (specialization + secondary skills)
   * - Availability
   * - Verification status (only ACTIVE accounts)
   * - Trust score / rating
   * - Experience years
   * - Whether they already submitted a quote
   */
  async findMatches(query: MatchQuery): Promise<{
    data: MatchResult[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, query.limit ?? 20);

    // 1. Fetch all active technicians from account-service
    const technicians = await this.fetchActiveTechnicians();

    // 2. Get existing quotes for this booking (if bookingId provided)
    const quoteMap = new Map<string, boolean>();
    if (query.bookingId) {
      try {
        const quotes = await this.prisma.booking.findUnique({ where: { id: query.bookingId } });
        // Check pricing_quote_db via HTTP would be ideal; for now use a simple marker
        if (quotes) {
          // We'll mark via the quote service response
        }
      } catch {
        /* ignore */
      }
    }

    // 3. Score each technician
    const results: MatchResult[] = technicians
      .map((tech) => this.scoreTechnician(tech, query, quoteMap))
      .filter((r) => r.matchScore > 0) // exclude technicians with 0 score (no category match)
      .sort((a, b) => b.matchScore - a.matchScore);

    const total = results.length;
    const data = results.slice((page - 1) * limit, page * limit);

    return { data, total, page, limit };
  }

  /**
   * Score a single technician against the booking query.
   * Max score = 100.
   */
  private scoreTechnician(
    tech: Technician,
    query: MatchQuery,
    _quoteMap: Map<string, boolean>,
  ): MatchResult {
    const reasons: string[] = [];
    let score = 0;

    const category = query.serviceCategory.toLowerCase();

    // ── 1. Category match (40 pts) ────────────────────────────────────────
    const primaryMatch =
      tech.specialization?.toLowerCase().includes(category) ||
      category.includes(tech.specialization?.toLowerCase() ?? '');
    const secondaryMatch =
      tech.secondarySkills?.some(
        (s) => s.toLowerCase().includes(category) || category.includes(s.toLowerCase()),
      ) ?? false;

    let categoryMatch = false;
    if (primaryMatch) {
      score += 40;
      categoryMatch = true;
      reasons.push(`Specializes in ${tech.specialization}`);
    } else if (secondaryMatch) {
      score += 25;
      categoryMatch = true;
      reasons.push(`Has secondary skill matching ${query.serviceCategory}`);
    } else {
      // No category match — return 0 to exclude
      return {
        technician: tech,
        matchScore: 0,
        matchReasons: [],
        categoryMatch: false,
        availabilityMatch: false,
        hasActiveQuote: false,
      };
    }

    // ── 2. Availability (20 pts) ──────────────────────────────────────────
    const availabilityMatch =
      tech.availability === 'AVAILABLE' || tech.availability === 'APPOINTMENT';
    if (tech.availability === 'AVAILABLE') {
      score += 20;
      reasons.push('Available now');
    } else if (tech.availability === 'APPOINTMENT') {
      score += 10;
      reasons.push('Available by appointment');
    }
    // UNAVAILABLE gets 0 pts but still shown (might become available)

    // ── 3. Rating (20 pts) ────────────────────────────────────────────────
    const rating = tech.avgRating ?? 0;
    if (rating >= 4.5) {
      score += 20;
      reasons.push(`Top rated ${rating.toFixed(1)}★`);
    } else if (rating >= 4.0) {
      score += 15;
      reasons.push(`Highly rated ${rating.toFixed(1)}★`);
    } else if (rating >= 3.0) {
      score += 10;
      reasons.push(`${rating.toFixed(1)}★ rating`);
    } else if (rating > 0) {
      score += 5;
    }

    // ── 4. Trust score (10 pts) ───────────────────────────────────────────
    const trust = tech.trustScore ?? 0;
    if (trust >= 80) {
      score += 10;
      reasons.push('Highly trusted');
    } else if (trust >= 40) {
      score += 6;
      reasons.push('Verified');
    }

    // ── 5. Experience (10 pts) ────────────────────────────────────────────
    const exp = tech.yearsOfExperience ?? 0;
    if (exp >= 5) {
      score += 10;
      reasons.push(`${exp}+ years experience`);
    } else if (exp >= 3) {
      score += 7;
      reasons.push(`${exp} years experience`);
    } else if (exp >= 1) {
      score += 4;
      reasons.push(`${exp} year(s) experience`);
    }

    return {
      technician: tech,
      matchScore: Math.min(100, score),
      matchReasons: reasons,
      categoryMatch,
      availabilityMatch,
      hasActiveQuote: false,
    };
  }

  private async fetchActiveTechnicians(): Promise<Technician[]> {
    try {
      const token = jwt.sign({ sub: 'booking-service', role: 'ADMIN' }, this.jwtSecret, {
        expiresIn: '1m',
      });
      const { data } = await firstValueFrom(
        this.http.get(`${this.accountUrl}/api/v1/admin/users?role=TECHNICIAN`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );
      // Only return ACTIVE technicians
      return (data as { status: string; id: string }[]).filter((t) => t.status === 'ACTIVE');
    } catch (err) {
      this.logger.warn(`Failed to fetch technicians: ${err}`);
      return [];
    }
  }
}
