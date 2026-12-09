import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

@Injectable()
export class JobClient {
  private readonly logger = new Logger(JobClient.name);
  private readonly url: string;
  private readonly key: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = this.config.get('JOB_MANAGEMENT_SERVICE_URL', 'http://localhost:3006');
    this.key = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  async getCompletedJobCount(technicianId: string): Promise<number> {
    try {
      const res = await firstValueFrom(
        this.http.get(
          `${this.url}/api/v1/jobs/internal/technician/${technicianId}/stats`,
          { headers: { 'x-internal-service': this.key } },
        ),
      );
      return res.data?.completedJobs ?? 0;
    } catch (err) {
      this.logger.warn(`Failed to fetch job count for ${technicianId}: ${err}`);
      return 0;
    }
  }
}
