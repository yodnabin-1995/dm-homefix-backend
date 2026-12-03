import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

/**
 * Calls booking-service to sync booking status when a job status changes.
 * Uses an internal service key so booking-service can authorize the request.
 */
@Injectable()
export class BookingClient {
  private readonly logger = new Logger(BookingClient.name);
  private readonly url: string;
  private readonly key: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = config.get('BOOKING_SERVICE_URL', 'http://localhost:3004');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  /** Sync booking status to match the completed/cancelled job */
  async syncStatus(bookingId: string, status: string): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch(
          `${this.url}/api/v1/bookings/${bookingId}/internal-status`,
          { status },
          { headers: { 'x-internal-service': this.key } },
        ),
      );
    } catch (err) {
      this.logger.warn(`Failed to sync booking ${bookingId} status to ${status}: ${err}`);
    }
  }

  /** Fetch booking details (customerId, serviceCategoryId, location) */
  async getBooking(
    bookingId: string,
  ): Promise<{ customerId: string; serviceCategoryId: string; location: string } | null> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.url}/api/v1/bookings/${bookingId}/internal`, {
          headers: { 'x-internal-service': this.key },
        }),
      );
      return res.data;
    } catch {
      return null;
    }
  }
}
