import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export interface BookingDetails {
  id: string;
  customerId: string;
  technicianId?: string;
  serviceCategoryId: string;
  status: string;
}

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

  async getBooking(bookingId: string): Promise<BookingDetails | null> {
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
