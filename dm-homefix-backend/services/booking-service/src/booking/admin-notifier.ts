import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';
import * as jwt from 'jsonwebtoken';

interface NotifPayload {
  type: string;
  subject: string;
  body: string;
}

@Injectable()
export class AdminNotifier {
  private readonly logger = new Logger(AdminNotifier.name);
  private readonly accountUrl: string;
  private readonly notifUrl: string;
  private readonly key: string;
  private readonly jwtSecret: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.accountUrl = config.get('ACCOUNT_SERVICE_URL', 'http://localhost:3001');
    this.notifUrl = config.get('NOTIFICATION_SERVICE_URL', 'http://localhost:3009');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    this.jwtSecret = config.get('JWT_ACCESS_SECRET', '');
  }

  async notify(payload: NotifPayload): Promise<void> {
    try {
      const token = jwt.sign({ sub: 'internal-service', role: 'ADMIN' }, this.jwtSecret, {
        expiresIn: '1m',
      });

      const { data: admins } = await firstValueFrom(
        this.http.get(`${this.accountUrl}/api/v1/admin/users?role=ADMIN`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      );

      if (!Array.isArray(admins) || admins.length === 0) return;

      await Promise.all(
        admins.map((admin: { id: string }) =>
          firstValueFrom(
            this.http.post(
              `${this.notifUrl}/api/v1/notifications/internal`,
              {
                recipientId: admin.id,
                channel: 'in-app',
                language: 'en',
                type: payload.type,
                subject: payload.subject,
                body: payload.body,
              },
              { headers: { 'x-internal-service': this.key } },
            ),
          ).catch((e) => this.logger.warn(`Failed admin notify ${admin.id}: ${e.message}`)),
        ),
      );

      this.logger.log(`Admin notified (${admins.length}): ${payload.subject}`);
    } catch (err) {
      this.logger.warn(`AdminNotifier error: ${err}`);
    }
  }
}
