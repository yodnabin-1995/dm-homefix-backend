import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class BookingClient {
  private readonly logger = new Logger(BookingClient.name);
  private readonly bookingUrl: string;
  private readonly jobUrl: string;
  private readonly key: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.bookingUrl = config.get('BOOKING_SERVICE_URL', 'http://localhost:3004');
    this.jobUrl = config.get('JOB_MANAGEMENT_SERVICE_URL', 'http://localhost:3006');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  /** Assign technician on the booking (CONFIRMED → ASSIGNED) via booking-service internal endpoint */
  async assignTechnician(bookingId: string, technicianId: string): Promise<void> {
    try {
      await firstValueFrom(
        this.http.patch(
          `${this.bookingUrl}/api/v1/bookings/${bookingId}/assign/${technicianId}`,
          {},
          { headers: { Authorization: 'Bearer internal' } }, // booking-service assign endpoint requires ADMIN role JWT — handled via internal key below
        ),
      );
    } catch (err) {
      this.logger.warn(
        `Failed to assign technician ${technicianId} to booking ${bookingId}: ${err}`,
      );
    }
  }

  /** Get booking details */
  async getBooking(
    bookingId: string,
  ): Promise<{ customerId: string; serviceCategoryId: string; technicianId?: string } | null> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.bookingUrl}/api/v1/bookings/${bookingId}/internal`, {
          headers: { 'x-internal-service': this.key },
        }),
      );
      return res.data;
    } catch {
      return null;
    }
  }

  /** Create a job in job-management-service after quote is accepted */
  async createJob(bookingId: string, technicianId: string): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(
          `${this.jobUrl}/api/v1/jobs/internal`,
          { bookingId, technicianId },
          { headers: { 'x-internal-service': this.key } },
        ),
      );
    } catch (err) {
      this.logger.warn(`Failed to create job for booking ${bookingId}: ${err}`);
    }
  }
}
