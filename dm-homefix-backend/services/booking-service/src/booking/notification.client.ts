import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export type NotifType =
  'BOOKING' | 'PAYMENT' | 'VERIFICATION' | 'REVIEW' | 'JOB' | 'SYSTEM' | 'GENERAL';

interface SendPayload {
  recipientId: string;
  type: NotifType;
  subject: string;
  body: string;
  channel?: string;
  language?: string;
}

@Injectable()
export class NotificationClient {
  private readonly logger = new Logger(NotificationClient.name);
  private readonly url: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = config.get('NOTIFICATION_SERVICE_URL', 'http://localhost:3009');
  }

  async send(payload: SendPayload): Promise<void> {
    try {
      const internalKey = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
      await firstValueFrom(
        this.http.post(
          `${this.url}/api/v1/notifications/internal`,
          {
            recipientId: payload.recipientId,
            type: payload.type,
            subject: payload.subject,
            body: payload.body,
            channel: payload.channel ?? 'in-app',
            language: payload.language ?? 'en',
          },
          {
            headers: { 'x-internal-service': internalKey },
          },
        ),
      );
    } catch (err) {
      this.logger.warn(`Failed to send notification to ${payload.recipientId}: ${err}`);
    }
  }
}
