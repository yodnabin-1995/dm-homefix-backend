import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { NotificationClient } from './notification.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import {
  BOOKING_EVENTS,
  BookingCreatedEvent,
  BookingCancelledEvent,
  BookingAssignedEvent,
  BookingStatusChangedEvent,
} from '@app/contracts/events/booking.events';
import { v4 as uuidv4 } from 'uuid';
import { firstValueFrom } from 'rxjs';

const CANCEL_ALLOWED = ['PENDING', 'CONFIRMED'];
const VALID_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['CONFIRMED', 'ASSIGNED', 'CANCELLED'], // PENDING→ASSIGNED allowed for self-accept
  CONFIRMED: ['ASSIGNED', 'CANCELLED'],
  ASSIGNED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

@Injectable()
export class BookingService {
  private readonly tvUrl: string;
  private readonly paymentUrl: string;
  private readonly internalKey: string;
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private prisma: PrismaService,
    private http: HttpService,
    private config: ConfigService,
    private notif: NotificationClient,
    private events: EventPublisher,
  ) {
    this.tvUrl = config.get('TECHNICIAN_VERIFICATION_SERVICE_URL', 'http://localhost:3002');
    this.paymentUrl = config.get('PAYMENT_SERVICE_URL', 'http://localhost:3007');
    this.internalKey = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
  }

  // ── Create booking ────────────────────────────────────────────────────────
  async create(customerId: string, dto: CreateBookingDto) {
    if (dto.idempotencyKey) {
      const existing = await this.prisma.booking.findFirst({
        where: { idempotencyKey: dto.idempotencyKey, customerId },
      });
      if (existing) return existing;
    }

    const booking = await this.prisma.booking.create({
      data: {
        id: uuidv4(),
        customerId,
        serviceCategoryId: dto.serviceCategoryId,
        problemDescription: dto.problemDescription,
        location: dto.location,
        preferredSchedule: new Date(dto.preferredSchedule),
        status: 'PENDING',
        idempotencyKey: dto.idempotencyKey,
      },
    });

    // Notify customer — booking received
    await this.notif.send({
      recipientId: customerId,
      type: 'BOOKING',
      subject: 'Booking Received',
      body: `Your booking for ${dto.serviceCategoryId} has been received and is pending confirmation. We will assign a technician shortly.`,
    });

    // Publish domain event
    this.events.publish({
      eventId: uuidv4(),
      eventType: BOOKING_EVENTS.CREATED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      bookingId: booking.id,
      customerId,
      serviceCategoryId: dto.serviceCategoryId,
      location: dto.location,
    } satisfies BookingCreatedEvent);

    return booking;
  }

  // ── List customer bookings ────────────────────────────────────────────────
  async findAll(customerId: string) {
    return this.prisma.booking.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ── Get one booking ───────────────────────────────────────────────────────
  async findOne(id: string, userId: string, role: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    if (role === 'CUSTOMER' && b.customerId !== userId) throw new ForbiddenException();
    return b;
  }

  // ── Cancel booking ────────────────────────────────────────────────────────
  async cancel(id: string, customerId: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    if (b.customerId !== customerId) throw new ForbiddenException();
    if (!CANCEL_ALLOWED.includes(b.status))
      throw new BadRequestException(`Cannot cancel booking in status: ${b.status}`);

    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    // Notify customer — booking cancelled
    await this.notif.send({
      recipientId: customerId,
      type: 'BOOKING',
      subject: 'Booking Cancelled',
      body: `Your booking for ${b.serviceCategoryId} has been cancelled successfully.`,
    });

    // Notify technician if already assigned
    if (b.technicianId) {
      await this.notif.send({
        recipientId: b.technicianId,
        type: 'JOB',
        subject: 'Booking Cancelled by Customer',
        body: `The customer has cancelled their booking for ${b.serviceCategoryId}. No action needed.`,
      });
    }

    // Publish domain event
    this.events.publish({
      eventId: uuidv4(),
      eventType: BOOKING_EVENTS.CANCELLED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      bookingId: id,
      customerId,
      technicianId: b.technicianId ?? null,
      serviceCategoryId: b.serviceCategoryId,
    } satisfies BookingCancelledEvent);

    return updated;
  }

  // ── Assign technician ─────────────────────────────────────────────────────
  async assignTechnician(bookingId: string, technicianId: string) {
    const b = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');

    // Verify technician eligibility via tv-service
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.tvUrl}/api/v1/verification/eligibility/${technicianId}`),
      );
      if (!res.data?.eligible) throw new BadRequestException('TECHNICIAN_NOT_ELIGIBLE');
    } catch (e: unknown) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException('CANNOT_VERIFY_TECHNICIAN_ELIGIBILITY');
    }

    if (!VALID_TRANSITIONS[b.status]?.includes('ASSIGNED'))
      throw new BadRequestException(`INVALID_TRANSITION: ${b.status} -> ASSIGNED`);

    const updated = await this.prisma.booking.update({
      where: { id: bookingId },
      data: { status: 'ASSIGNED', technicianId },
    });

    // Notify customer — technician assigned
    await this.notif.send({
      recipientId: b.customerId,
      type: 'BOOKING',
      subject: 'Technician Assigned',
      body: `Great news! A verified technician has been assigned to your ${b.serviceCategoryId} booking. They will contact you soon.`,
    });

    // Notify technician — new job
    await this.notif.send({
      recipientId: technicianId,
      type: 'JOB',
      subject: 'New Job Assigned',
      body: `You have been assigned a new job: ${b.serviceCategoryId} at ${b.location}. Please check your jobs page for details.`,
    });

    // Publish domain event
    this.events.publish({
      eventId: uuidv4(),
      eventType: BOOKING_EVENTS.ASSIGNED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      bookingId,
      customerId: b.customerId,
      technicianId,
      serviceCategoryId: b.serviceCategoryId,
      location: b.location,
    } satisfies BookingAssignedEvent);

    return updated;
  }

  // ── Update booking status ─────────────────────────────────────────────────
  async updateStatus(id: string, newStatus: string, _userId: string, _role: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');

    if (!VALID_TRANSITIONS[b.status]?.includes(newStatus))
      throw new BadRequestException(`INVALID_TRANSITION: ${b.status} -> ${newStatus}`);

    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: newStatus },
    });

    // Send relevant notification based on new status
    if (newStatus === 'CONFIRMED') {
      await this.notif.send({
        recipientId: b.customerId,
        type: 'BOOKING',
        subject: 'Booking Confirmed',
        body: `Your ${b.serviceCategoryId} booking has been confirmed. We are finding the best technician for you.`,
      });
    } else if (newStatus === 'IN_PROGRESS') {
      await this.notif.send({
        recipientId: b.customerId,
        type: 'BOOKING',
        subject: 'Service Started',
        body: `Your ${b.serviceCategoryId} service has started. The technician is working on your request.`,
      });
    } else if (newStatus === 'COMPLETED') {
      await this.notif.send({
        recipientId: b.customerId,
        type: 'BOOKING',
        subject: 'Service Completed',
        body: `Your ${b.serviceCategoryId} service has been completed. Please rate your experience to help other customers.`,
      });
      if (b.technicianId) {
        await this.notif.send({
          recipientId: b.technicianId,
          type: 'JOB',
          subject: 'Job Completed',
          body: `Your job for ${b.serviceCategoryId} has been marked as completed. Great work!`,
        });
      }
      // Auto-trigger payment for completed booking
      this.triggerPayment(id).catch(() => {
        /* silent — payment-service logs its own errors */
      });
    }

    // Publish domain event for every status change
    this.events.publish({
      eventId: uuidv4(),
      eventType: BOOKING_EVENTS.STATUS_CHANGED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      bookingId: id,
      customerId: b.customerId,
      technicianId: b.technicianId ?? null,
      serviceCategoryId: b.serviceCategoryId,
      newStatus,
      previousStatus: b.status,
    } satisfies BookingStatusChangedEvent);

    return updated;
  }

  // ── Technician: list bookings assigned to them ───────────────────────────
  async findByTechnician(technicianId: string) {
    return this.prisma.booking.findMany({
      where: { technicianId },
      orderBy: { createdAt: 'desc' },
    });
  }

  // ── Technician: browse open bookings they can accept ─────────────────────
  async findOpen(_technicianId: string) {
    // Show PENDING bookings not yet assigned to anyone
    return this.prisma.booking.findMany({
      where: {
        status: { in: ['PENDING', 'CONFIRMED'] },
        technicianId: null,
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  // ── Technician: self-accept a booking (first-come, first-served) ──────────
  async selfAccept(bookingId: string, technicianId: string) {
    const b = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');

    // Only PENDING or CONFIRMED bookings with no technician yet
    if (!['PENDING', 'CONFIRMED'].includes(b.status))
      throw new BadRequestException(`BOOKING_NOT_AVAILABLE: status is ${b.status}`);
    if (b.technicianId) throw new BadRequestException('BOOKING_ALREADY_ASSIGNED');

    // Verify the technician is eligible
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.tvUrl}/api/v1/verification/eligibility/${technicianId}`),
      );
      if (!res.data?.eligible) throw new BadRequestException('TECHNICIAN_NOT_ELIGIBLE');
    } catch (e: unknown) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException('CANNOT_VERIFY_TECHNICIAN_ELIGIBILITY');
    }

    // Atomic update — only succeeds if still unassigned (race condition protection)
    const updated = await this.prisma.booking.updateMany({
      where: { id: bookingId, technicianId: null, status: { in: ['PENDING', 'CONFIRMED'] } },
      data: { status: 'ASSIGNED', technicianId },
    });

    if (updated.count === 0)
      throw new BadRequestException('BOOKING_ALREADY_TAKEN — another technician accepted first');

    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });

    // Auto-create job in job-service
    this.createJobRecord(bookingId, technicianId).catch(() => {});

    // Notify customer
    await this.notif.send({
      recipientId: b.customerId,
      type: 'BOOKING',
      subject: 'Technician On the Way',
      body: `A verified technician has accepted your ${b.serviceCategoryId} booking and will be in touch shortly.`,
    });

    // Notify technician
    await this.notif.send({
      recipientId: technicianId,
      type: 'JOB',
      subject: 'You Accepted a Job',
      body: `You have accepted the ${b.serviceCategoryId} job at ${b.location}. The customer has been notified.`,
    });

    return booking;
  }

  // ── Fire-and-forget: create job record in job-management-service ──────────
  private async createJobRecord(bookingId: string, technicianId: string): Promise<void> {
    const jobUrl = this.config.get('JOB_MANAGEMENT_SERVICE_URL', 'http://localhost:3006');
    try {
      await firstValueFrom(
        this.http.post(
          `${jobUrl}/api/v1/jobs/internal`,
          { bookingId, technicianId },
          { headers: { 'x-internal-service': this.internalKey } },
        ),
      );
    } catch (err) {
      this.logger.warn(`Failed to create job record for booking ${bookingId}: ${err}`);
    }
  }

  // ── Admin list all bookings ───────────────────────────────────────────────
  async adminList() {
    return this.prisma.booking.findMany({ orderBy: { createdAt: 'desc' } });
  }

  // ── Internal: get booking fields for other services ──────────────────────
  async getInternal(id: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    return {
      id: b.id,
      customerId: b.customerId,
      technicianId: b.technicianId,
      serviceCategoryId: b.serviceCategoryId,
      location: b.location,
      status: b.status,
    };
  }

  // ── Internal: sync status pushed by job-service ───────────────────────────
  async syncStatusFromJob(id: string, newStatus: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: newStatus },
    });
    if (newStatus === 'COMPLETED') {
      this.triggerPayment(id).catch(() => {});
    }
    return updated;
  }

  // ── Fire-and-forget: call payment-service to initiate payment ─────────────
  private async triggerPayment(bookingId: string): Promise<void> {
    try {
      await firstValueFrom(
        this.http.post(
          `${this.paymentUrl}/api/v1/payments/internal/trigger/${bookingId}`,
          {},
          { headers: { 'x-internal-service': this.internalKey } },
        ),
      );
    } catch (err) {
      this.logger.warn(`Payment trigger failed for booking ${bookingId}: ${err}`);
    }
  }
}
