import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateJobDto } from './dto/create-job.dto';
import { UpdateJobStatusDto } from './dto/update-job-status.dto';
import { BookingClient } from './booking.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import { JOB_EVENTS } from '@app/contracts/events/job.events';
import { v4 as uuidv4 } from 'uuid';
import { register, Counter } from 'prom-client';

const TRANSITIONS: Record<string, string[]> = {
  ASSIGNED: ['TECHNICIAN_EN_ROUTE', 'CANCELLED'],
  TECHNICIAN_EN_ROUTE: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};

// Job status → matching booking status for sync
const BOOKING_STATUS_MAP: Record<string, string> = {
  TECHNICIAN_EN_ROUTE: 'ASSIGNED',
  IN_PROGRESS: 'IN_PROGRESS',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
};

@Injectable()
export class JobService {
  private jobsCompletedCounter!: Counter<string>;
  constructor(
    private prisma: PrismaService,
    private bookingClient: BookingClient,
    private events: EventPublisher,
  ) {
    this.jobsCompletedCounter = register.getSingleMetric(
      'dmhomefix_jobs_completed_total',
    ) as Counter<string>;
  }

  async createJob(dto: CreateJobDto) {
    return this.prisma.job.create({
      data: {
        id: uuidv4(),
        bookingId: dto.bookingId,
        technicianId: dto.technicianId,
        status: 'ASSIGNED',
      },
    });
  }

  async getJobByBookingId(bookingId: string) {
    const job = await this.prisma.job.findFirst({
      where: { bookingId },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    });
    if (!job) throw new NotFoundException('JOB_NOT_FOUND');
    return job;
  }

  async updateStatus(jobId: string, userId: string, role: string, dto: UpdateJobStatusDto) {
    const job = await this.prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new NotFoundException('JOB_NOT_FOUND');
    if (role === 'TECHNICIAN' && job.technicianId !== userId) throw new ForbiddenException();
    if (!(TRANSITIONS[job.status] ?? []).includes(dto.status))
      throw new BadRequestException(`INVALID_TRANSITION: ${job.status} -> ${dto.status}`);

    const updated = await this.prisma.job.update({
      where: { id: jobId },
      data: {
        status: dto.status,
        completedAt: dto.status === 'COMPLETED' ? new Date() : undefined,
      },
    });

    if (dto.status === 'COMPLETED') {
      this.jobsCompletedCounter.inc();
    }
    if (dto.status === 'COMPLETED') {
      this.jobsCompletedCounter.inc();
    }
    await this.prisma.jobStatusHistory.create({
      data: {
        id: uuidv4(),
        jobId,
        fromStatus: job.status,
        toStatus: dto.status,
        changedBy: userId,
      },
    });

    // ── Fetch booking details ─────────────────────────────────────────────
    const booking = await this.bookingClient.getBooking(job.bookingId);
    const serviceLabel = booking?.serviceCategoryId ?? 'your service';

    // ── Publish RabbitMQ event (notification-service handles notifications)
    this.events.publish({
      eventId: uuidv4(),
      eventType: JOB_EVENTS.STATUS_CHANGED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      jobId,
      bookingId: job.bookingId,
      technicianId: job.technicianId,
      newStatus: dto.status,
      customerId: booking?.customerId ?? null,
      serviceCategoryId: serviceLabel,
    });

    // ── Sync booking status (keep both state machines aligned) ───────────
    const bookingStatus = BOOKING_STATUS_MAP[dto.status];
    if (bookingStatus) await this.bookingClient.syncStatus(job.bookingId, bookingStatus);

    return updated;
  }

  async getJob(jobId: string) {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    });
    if (!job) throw new NotFoundException('JOB_NOT_FOUND');

    // Enrich with booking details
    const booking = await this.bookingClient.getBooking(job.bookingId);
    return {
      ...job,
      serviceCategoryId: booking?.serviceCategoryId ?? null,
      location: booking?.location ?? null,
    };
  }

  async getJobsByTechnician(technicianId: string) {
    const jobs = await this.prisma.job.findMany({
      where: { technicianId },
      orderBy: { createdAt: 'desc' },
    });

    // Enrich each job with booking details + payment amount
    return Promise.all(
      jobs.map(
        async (job: {
          id: string;
          bookingId: string;
          technicianId: string;
          status: string;
          completedAt: Date | null;
          createdAt: Date;
          updatedAt: Date;
        }) => {
          const booking = await this.bookingClient.getBooking(job.bookingId);

          // Fetch payment for completed jobs
          let finalAmount = null;
          if (job.status === 'COMPLETED') {
            const payment = await this.bookingClient.getPayment(job.bookingId);
            if (payment) {
              finalAmount = payment.amountMinorUnits / 100; // Convert minor units to major (cents to ETB)
            }
          }

          return {
            ...job,
            serviceCategoryId: booking?.serviceCategoryId ?? null,
            location: booking?.location ?? null,
            finalAmount,
          };
        },
      ),
    );
  }

  async adminList() {
    return this.prisma.job.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async getCompletedCountByTechnician(technicianId: string): Promise<number> {
    return this.prisma.job.count({
      where: { technicianId, status: 'COMPLETED' },
    });
  }
}
