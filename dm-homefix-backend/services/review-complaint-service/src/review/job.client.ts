import { Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { firstValueFrom } from 'rxjs';

export interface JobDetails {
  id: string;
  bookingId: string;
  technicianId: string;
  status: string;
}

@Injectable()
export class JobClient {
  private readonly logger = new Logger(JobClient.name);
  private readonly url: string;
  private readonly key: string;

  constructor(
    private http: HttpService,
    private config: ConfigService,
  ) {
    this.url = config.get('JOB_MANAGEMENT_SERVICE_URL', 'http://localhost:3006');
    this.key = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  async getJob(jobId: string): Promise<JobDetails | null> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.url}/api/v1/jobs/internal/${jobId}`, {
          headers: { 'x-internal-service': this.key },
        }),
      );
      return res.data;
    } catch {
      return null;
    }
  }
}
