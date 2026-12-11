import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { AccountStatus } from '@prisma/client';
import { JobClient } from './job.client';
import { ReviewClient } from './review.client';

/** All fields that can be written via PATCH /profile */
const UPDATABLE_FIELDS = [
  'firstName',
  'lastName',
  'phone',
  'tagline',
  'preferredLanguage',
  'serviceLocation',
  'specialization',
  'secondarySkills',
  'yearsOfExperience',
  'hourlyRate',
  'availability',
  'serviceRadius',
  'bio',
  'whyChooseMe',
  'languages',
  'portfolioUrls',
  'previousEmployer',
  'facebookUrl',
  'linkedinUrl',
  'telegramHandle',
] as const;

/** Fields returned to the authenticated user (self) */
const PROFILE_SELECT = {
  id: true,
  email: true,
  phone: true,
  firstName: true,
  lastName: true,
  role: true,
  status: true,
  preferredLanguage: true,
  avatarUrl: true,
  tagline: true,
  specialization: true,
  secondarySkills: true,
  yearsOfExperience: true,
  hourlyRate: true,
  availability: true,
  serviceLocation: true,
  serviceRadius: true,
  bio: true,
  whyChooseMe: true,
  languages: true,
  portfolioUrls: true,
  previousEmployer: true,
  facebookUrl: true,
  linkedinUrl: true,
  telegramHandle: true,
  trustScore: true,
  avgRating: true,
  totalJobs: true,
  isEmailVerified: true,
  isPhoneVerified: true,
  createdAt: true,
  updatedAt: true,
};

/** Fields returned on the public technician profile (no sensitive data) */
const PUBLIC_TECH_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
  tagline: true,
  specialization: true,
  secondarySkills: true,
  yearsOfExperience: true,
  hourlyRate: true,
  availability: true,
  serviceLocation: true,
  serviceRadius: true,
  bio: true,
  whyChooseMe: true,
  languages: true,
  portfolioUrls: true,
  previousEmployer: true,
  facebookUrl: true,
  linkedinUrl: true,
  telegramHandle: true,
  trustScore: true,
  avgRating: true,
  totalJobs: true,
  status: true,
  createdAt: true,
  // phone visible on public profile (customers need to call)
  phone: true,
};

/** Fields returned in admin user list */
const ADMIN_LIST_SELECT = {
  id: true,
  email: true,
  phone: true,
  firstName: true,
  lastName: true,
  role: true,
  status: true,
  avatarUrl: true,
  tagline: true,
  specialization: true,
  yearsOfExperience: true,
  hourlyRate: true,
  availability: true,
  serviceLocation: true,
  trustScore: true,
  avgRating: true,
  totalJobs: true,
  createdAt: true,
  updatedAt: true,
};

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private storage: StorageService,
    private jobClient: JobClient,
    private reviewClient: ReviewClient,
  ) {}

  async findById(id: string) {
    const user = await this.prisma.account.findUnique({ where: { id } });
    if (!user) throw new NotFoundException('Account not found');
    return user;
  }

  async findByEmail(email: string) {
    return this.prisma.account.findUnique({ where: { email } });
  }

  async findByPhone(phone: string) {
    return this.prisma.account.findUnique({ where: { phone } });
  }

  async updateProfile(id: string, dto: UpdateProfileDto) {
    const data: Record<string, unknown> = { updatedAt: new Date() };

    // Copy every updatable field that was provided
    for (const field of UPDATABLE_FIELDS) {
      if ((dto as Record<string, unknown>)[field] !== undefined) {
        data[field] = (dto as Record<string, unknown>)[field];
      }
    }

    // Handle avatar key → resolve to full URL
    if (dto.avatarKey !== undefined) {
      data.avatarUrl = this.storage.getPublicUrl(dto.avatarKey);
    }

    return this.prisma.account.update({ where: { id }, data, select: PROFILE_SELECT });
  }

  async uploadAvatar(id: string, file: Express.Multer.File): Promise<{ avatarUrl: string }> {
    const objectKey = await this.storage.uploadAvatar(id, file.buffer, file.mimetype);
    const avatarUrl = this.storage.getPublicUrl(objectKey);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await this.prisma.account.update({ where: { id }, data: { avatarUrl } as any });
    return { avatarUrl };
  }

  async removeAvatar(id: string): Promise<{ avatarUrl: null }> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await this.prisma.account.update({ where: { id }, data: { avatarUrl: null } as any });
    return { avatarUrl: null };
  }

  async getProfile(id: string) {
    const user = await this.prisma.account.findUnique({ where: { id }, select: PROFILE_SELECT });
    if (!user) throw new NotFoundException('Account not found');
    return user;
  }

  /** Public technician profile — safe to expose without auth */
  async getTechnicianProfile(id: string) {
    const tech = await this.prisma.account.findUnique({
      where: { id, role: 'TECHNICIAN' },
      select: PUBLIC_TECH_SELECT,
    });
    if (!tech) throw new NotFoundException('Technician not found');
    // Enrich with live counts from job-service and review-service in parallel
    const [totalJobs, reviewStats] = await Promise.all([
      this.jobClient.getCompletedJobCount(id),
      this.reviewClient.getStats(id),
    ]);
    return { ...tech, totalJobs, avgRating: reviewStats.avgRating };
  }

  /** Public list of active technicians — safe to expose without auth */
  async listTechnicians(search?: string, specialization?: string) {
    const techs = await this.prisma.account.findMany({
      where: {
        role: 'TECHNICIAN',
        status: 'ACTIVE',
        ...(search
          ? {
              OR: [
                { firstName: { contains: search, mode: 'insensitive' } },
                { lastName: { contains: search, mode: 'insensitive' } },
                { tagline: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(specialization
          ? {
              specialization: { contains: specialization, mode: 'insensitive' },
            }
          : {}),
      },
      select: PUBLIC_TECH_SELECT,
      orderBy: { trustScore: 'desc' },
    });
    // Enrich all with live job counts and ratings in parallel
    return Promise.all(
      techs.map(async (t: { id: string; [key: string]: unknown }) => {
        const [totalJobs, reviewStats] = await Promise.all([
          this.jobClient.getCompletedJobCount(t.id),
          this.reviewClient.getStats(t.id),
        ]);
        return { ...t, totalJobs, avgRating: reviewStats.avgRating };
      }),
    );
  }

  /** Admin: list all users, optionally filter by role */
  async findAll(role?: string) {
    return this.prisma.account.findMany({
      where: role ? { role: role as 'CUSTOMER' | 'TECHNICIAN' | 'ADMIN' } : undefined,
      select: ADMIN_LIST_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Delegates to TrustScoreEngine — kept for backward compatibility with tv-service HTTP call */
  async updateTrustScore(
    technicianId: string,
    _avgRating: number,
    _totalJobs: number,
    _isVerified: boolean,
  ) {
    // Grant the verification component (25 pts) and trigger a full recalculation
    await this.prisma.account.updateMany({
      where: { id: technicianId },
      data: { techScoreVerification: 25 },
    });
    // The TrustScoreEngine also subscribes to technician_verification.approved via RabbitMQ
    // so this HTTP path is a synchronous fallback for the tv-service call
    return { message: 'Trust score recalculation triggered' };
  }

  async setStatus(id: string, status: AccountStatus) {
    return this.prisma.account.update({
      where: { id },
      data: { status, updatedAt: new Date() },
      select: { id: true, email: true, role: true, status: true },
    });
  }

  async deleteAccount(id: string) {
    return this.prisma.account.delete({ where: { id } });
  }
}
