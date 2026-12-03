import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

type NotifType = 'BOOKING' | 'JOB' | 'PAYMENT' | 'SYSTEM';

interface SendPayload {
  recipientId: string;
  type: NotifType;
  subject: string;
  body: string;
}

@Injectable()
export class NotificationClient {
  private readonly logger = new Logger(NotificationClient.name);
  private readonly url: string;
  private readonly key: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = config.get('NOTIFICATION_SERVICE_URL', 'http://localhost:3009');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  async send(payload: SendPayload): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(
          `${this.url}/api/v1/notifications/internal`,
          { ...payload, channel: 'in-app', language: 'en' },
          { headers: { 'x-internal-service': this.key } },
        ),
      );
    } catch (err) {
      this.logger.warn(`Notification failed for ${payload.recipientId}: ${err}`);
    }
  }
}
