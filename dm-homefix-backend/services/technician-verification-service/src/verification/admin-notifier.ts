import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';

interface NotifPayload {
  type: string;
  subject: string;
  body: string;
}

/**
 * Fetches all ADMIN user IDs from account-service and sends
 * an in-app notification to each one via notification-service.
 */
@Injectable()
export class AdminNotifier {
  private readonly logger = new Logger(AdminNotifier.name);
  private readonly accountUrl: string;
  private readonly notifUrl: string;
  private readonly key: string;

  constructor(private config: ConfigService) {
    this.accountUrl = config.get('ACCOUNT_SERVICE_URL',      'http://localhost:3001');
    this.notifUrl   = config.get('NOTIFICATION_SERVICE_URL', 'http://localhost:3009');
    this.key        = config.get('INTERNAL_SERVICE_KEY',     'dm-homefix-internal');
  }

  async notify(payload: NotifPayload): Promise<void> {
    try {
      // 1. Fetch all admin user IDs
      const { data: admins } = await axios.get(
        `${this.accountUrl}/api/v1/admin/users?role=ADMIN`,
        { headers: { Authorization: `Bearer ${this.generateInternalToken()}` } },
      );

      if (!Array.isArray(admins) || admins.length === 0) return;

      // 2. Send notification to each admin in parallel
      await Promise.all(
        admins.map((admin: { id: string }) =>
          axios.post(
            `${this.notifUrl}/api/v1/notifications/internal`,
            {
              recipientId: admin.id,
              channel:     'in-app',
              language:    'en',
              type:        payload.type,
              subject:     payload.subject,
              body:        payload.body,
            },
            { headers: { 'x-internal-service': this.key } },
          ).catch(err => this.logger.warn(`Failed to notify admin ${admin.id}: ${err.message}`)),
        ),
      );

      this.logger.log(`Admin notification sent to ${admins.length} admin(s): ${payload.subject}`);
    } catch (err) {
      this.logger.warn(`AdminNotifier failed: ${err}`);
    }
  }

  /**
   * Generate a minimal internal JWT so the account-service admin endpoint accepts the request.
   * We use a simple shared-secret approach for internal service calls.
   */
  private generateInternalToken(): string {
    // The admin/users endpoint uses JwtAuthGuard which requires a valid JWT.
    // We sign a service-identity token using the same JWT_ACCESS_SECRET.
    try {
      const jwt = require('jsonwebtoken');
      const secret = this.config.get('JWT_ACCESS_SECRET', '');
      return jwt.sign({ sub: 'internal-service', role: 'ADMIN' }, secret, { expiresIn: '1m' });
    } catch {
      return '';
    }
  }
}
