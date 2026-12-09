import {
  Injectable,
  ConflictException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateReviewDto } from './dto/create-review.dto';
import { JobClient } from './job.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import { REVIEW_EVENTS, ReviewSubmittedEvent } from '@app/contracts/events/review.events';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class ReviewService {
  constructor(
    private prisma: PrismaService,
    private jobClient: JobClient,
    private events: EventPublisher,
  ) {}

  async create(customerId: string, dto: CreateReviewDto) {
    // ── Guard 1: job must exist ───────────────────────────────────────────
    const job = await this.jobClient.getJob(dto.jobId);
    if (!job) throw new NotFoundException('JOB_NOT_FOUND');

    // ── Guard 2: job must be completed ────────────────────────────────────
    if (job.status !== 'COMPLETED') {
      throw new BadRequestException(
        'JOB_NOT_COMPLETED — reviews can only be submitted after the job is completed',
      );
    }

    // ── Guard 3: prevent duplicate ────────────────────────────────────────
    const existing = await this.prisma.review.findFirst({
      where: { jobId: dto.jobId, customerId },
    });
    if (existing) throw new ConflictException('REVIEW_ALREADY_SUBMITTED');

    // ── Use technicianId from the authoritative job record ────────────────
    const review = await this.prisma.review.create({
      data: {
        id: uuidv4(),
        jobId: dto.jobId,
        customerId,
        technicianId: job.technicianId,
        rating: dto.rating,
        comment: dto.comment,
      },
    });

    // Publish event — notification-service will notify the technician
    this.events.publish({
      eventId: uuidv4(),
      eventType: REVIEW_EVENTS.SUBMITTED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      reviewId: review.id,
      jobId: dto.jobId,
      customerId,
      technicianId: job.technicianId,
      rating: dto.rating,
    } satisfies ReviewSubmittedEvent);

    return review;
  }

  async getForTechnician(technicianId: string) {
    return this.prisma.review.findMany({ where: { technicianId }, orderBy: { createdAt: 'desc' } });
  }

  async getForJob(jobId: string) {
    return this.prisma.review.findMany({ where: { jobId } });
  }

  async getByCustomer(customerId: string) {
    return this.prisma.review.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAll() {
    return this.prisma.review.findMany({ orderBy: { createdAt: 'desc' } });
  }
}
