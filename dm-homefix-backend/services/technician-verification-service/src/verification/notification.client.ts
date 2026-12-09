import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

interface SendNotifDto {
  recipientId: string;
  type: 'JOB' | 'BOOKING' | 'SYSTEM';
  subject: string;
  body: string;
}

@Injectable()
export class NotificationClient {
  private readonly logger = new Logger(NotificationClient.name);
  private readonly url: string;
  private readonly key: string;

  constructor(private config: ConfigService) {
    this.url = config.get('NOTIFICATION_SERVICE_URL', 'http://localhost:3009');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  async send(dto: SendNotifDto): Promise<void> {
    try {
      await axios.post(`${this.url}/api/v1/notifications/internal`, dto, {
        headers: { 'x-internal-service': this.key },
      });
    } catch (err) {
      this.logger.warn(`Failed to send notification to ${dto.recipientId}: ${err}`);
    }
  }
}
