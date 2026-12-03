import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateJobDto } from './dto/create-job.dto';
import { UpdateJobStatusDto } from './dto/update-job-status.dto';
import { NotificationClient } from './notification.client';
import { BookingClient } from './booking.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import { JOB_EVENTS, JobStatusChangedEvent } from '@app/contracts/events/job.events';
import { v4 as uuidv4 } from 'uuid';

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
  constructor(
    private prisma: PrismaService,
    private notif: NotificationClient,
    private bookingClient: BookingClient,
    private events: EventPublisher,
  ) {}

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

    await this.prisma.jobStatusHistory.create({
      data: {
        id: uuidv4(),
        jobId,
        fromStatus: job.status,
        toStatus: dto.status,
        changedBy: userId,
      },
    });

    // ── Publish RabbitMQ event ────────────────────────────────────────────
    this.events.publish({
      eventId: uuidv4(),
      eventType: JOB_EVENTS.STATUS_CHANGED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      jobId,
      bookingId: job.bookingId,
      technicianId: job.technicianId,
      newStatus: dto.status,
    } satisfies JobStatusChangedEvent);

    // ── Fetch booking details for notifications ───────────────────────────
    const booking = await this.bookingClient.getBooking(job.bookingId);
    const serviceLabel = booking?.serviceCategoryId ?? 'your service';
    const customerId = booking?.customerId;

    // ── Sync booking status (keep both state machines aligned) ───────────
    const bookingStatus = BOOKING_STATUS_MAP[dto.status];
    if (bookingStatus) await this.bookingClient.syncStatus(job.bookingId, bookingStatus);

    // ── Notifications ─────────────────────────────────────────────────────
    if (dto.status === 'TECHNICIAN_EN_ROUTE') {
      if (customerId)
        await this.notif.send({
          recipientId: customerId,
          type: 'JOB',
          subject: 'Technician On the Way',
          body: `Your technician is on the way for the ${serviceLabel} service. Please be available.`,
        });
    } else if (dto.status === 'IN_PROGRESS') {
      if (customerId)
        await this.notif.send({
          recipientId: customerId,
          type: 'JOB',
          subject: 'Service In Progress',
          body: `Your ${serviceLabel} service has started.`,
        });
    } else if (dto.status === 'COMPLETED') {
      if (customerId)
        await this.notif.send({
          recipientId: customerId,
          type: 'JOB',
          subject: 'Service Completed ✓',
          body: `Your ${serviceLabel} service has been completed. Please rate your experience.`,
        });
      await this.notif.send({
        recipientId: job.technicianId,
        type: 'JOB',
        subject: 'Job Completed',
        body: `Your job for ${serviceLabel} is complete. Great work!`,
      });
    } else if (dto.status === 'CANCELLED') {
      await this.notif.send({
        recipientId: job.technicianId,
        type: 'JOB',
        subject: 'Job Cancelled',
        body: `The ${serviceLabel} job has been cancelled.`,
      });
      if (customerId)
        await this.notif.send({
          recipientId: customerId,
          type: 'JOB',
          subject: 'Job Cancelled',
          body: `Your ${serviceLabel} job has been cancelled. Please contact support if you need help.`,
        });
    }

    return updated;
  }

  async getJob(jobId: string) {
    const job = await this.prisma.job.findUnique({
      where: { id: jobId },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    });
    if (!job) throw new NotFoundException('JOB_NOT_FOUND');
    return job;
  }

  async getJobsByTechnician(technicianId: string) {
    return this.prisma.job.findMany({ where: { technicianId }, orderBy: { createdAt: 'desc' } });
  }

  async adminList() {
    return this.prisma.job.findMany({ orderBy: { createdAt: 'desc' } });
  }
}
