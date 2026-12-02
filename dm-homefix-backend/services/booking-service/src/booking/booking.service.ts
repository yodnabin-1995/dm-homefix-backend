import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { NotificationClient } from './notification.client';
import { v4 as uuidv4 } from 'uuid';
import { firstValueFrom } from 'rxjs';

const CANCEL_ALLOWED = ['PENDING', 'CONFIRMED'];
const VALID_TRANSITIONS: Record<string, string[]> = {
  PENDING:    ['CONFIRMED', 'CANCELLED'],
  CONFIRMED:  ['ASSIGNED',  'CANCELLED'],
  ASSIGNED:   ['IN_PROGRESS','CANCELLED'],
  IN_PROGRESS:['COMPLETED'],
  COMPLETED:  [],
  CANCELLED:  [],
};

@Injectable()
export class BookingService {
  private readonly tvUrl: string;

  constructor(
    private prisma: PrismaService,
    private http: HttpService,
    private config: ConfigService,
    private notif: NotificationClient,
  ) {
    this.tvUrl = config.get('TECHNICIAN_VERIFICATION_SERVICE_URL', 'http://localhost:3002');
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
    }

    return updated;
  }

  // ── Admin list all bookings ───────────────────────────────────────────────
  async adminList() {
    return this.prisma.booking.findMany({ orderBy: { createdAt: 'desc' } });
  }
}
