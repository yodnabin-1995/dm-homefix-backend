import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

interface ReviewStats {
  avgRating: number;
  totalReviews: number;
}

@Injectable()
export class ReviewClient {
  private readonly logger = new Logger(ReviewClient.name);
  private readonly url: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = this.config.get('REVIEW_SERVICE_URL', 'http://localhost:3008');
  }

  /** Fetch live avg rating and review count for a technician */
  async getStats(technicianId: string): Promise<ReviewStats> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.url}/api/v1/reviews/technician/${technicianId}`),
      );
      const reviews: { rating: number }[] = res.data ?? [];
      if (reviews.length === 0) return { avgRating: 0, totalReviews: 0 };
      const avg = reviews.reduce((s, r) => s + r.rating, 0) / reviews.length;
      return { avgRating: Math.round(avg * 10) / 10, totalReviews: reviews.length };
    } catch (err) {
      this.logger.warn(`Failed to fetch review stats for ${technicianId}: ${err}`);
      return { avgRating: 0, totalReviews: 0 };
    }
  }
}
