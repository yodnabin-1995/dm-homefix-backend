import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

interface TechnicianProfile {
  id: string;
  firstName: string;
  lastName: string;
  email?: string;
  phone: string;
  avatarUrl?: string;
  avgRating?: number;
  totalJobs?: number;
}

@Injectable()
export class AccountClient {
  private readonly logger = new Logger(AccountClient.name);
  private readonly url: string;
  private readonly key: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = config.get('ACCOUNT_SERVICE_URL', 'http://localhost:3001');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  /** Get technician profile by ID */
  async getTechnicianProfile(technicianId: string): Promise<TechnicianProfile | null> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.url}/api/v1/technicians/${technicianId}/profile`),
      );
      return res.data;
    } catch (err) {
      this.logger.warn(`Failed to fetch technician profile ${technicianId}: ${err}`);
      return null;
    }
  }
}
