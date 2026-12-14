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
import { Prisma } from '../prisma/generated';
import { CreateBookingDto } from './dto/create-booking.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { AdminNotifier } from './admin-notifier';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import {
  BOOKING_EVENTS,
  BookingCreatedEvent,
  BookingCancelledEvent,
  BookingAssignedEvent,
  BookingStatusChangedEvent,
} from '@app/contracts/events/booking.events';
import { v4 as uuidv4 } from 'uuid';
import { register, Counter, Gauge } from 'prom-client';
import { firstValueFrom } from 'rxjs';

const CANCEL_ALLOWED = ['PENDING', 'CONFIRMED'];
const VALID_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['CONFIRMED', 'ASSIGNED', 'CANCELLED'],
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
  private readonly catalogUrl: string;
  private readonly internalKey: string;
  private readonly logger = new Logger(BookingService.name);
  private bookingsCounter!: Counter<string>;
  private activeBookingsGauge!: Gauge<string>;

  constructor(
    private prisma: PrismaService,
    private http: HttpService,
    private config: ConfigService,
    private events: EventPublisher,
    private adminNotif: AdminNotifier,
  ) {
    this.tvUrl = config.get('TECHNICIAN_VERIFICATION_SERVICE_URL', 'http://localhost:3002');
    this.paymentUrl = config.get('PAYMENT_SERVICE_URL', 'http://localhost:3007');
    this.catalogUrl = config.get('SERVICE_CATALOG_SERVICE_URL', 'http://localhost:3003');
    this.internalKey = config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    this.bookingsCounter = register.getSingleMetric(
      'dmhomefix_bookings_created_total',
    ) as Counter<string>;
    this.activeBookingsGauge = register.getSingleMetric(
      'dmhomefix_active_bookings',
    ) as Gauge<string>;
  }

  // ── Helper: fetch service category name ───────────────────────────────────
  private async fetchServiceCategoryName(categoryId: string): Promise<string> {
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.catalogUrl}/api/v1/service-categories/${categoryId}`),
      );
      return res.data?.name || categoryId;
    } catch (err) {
      this.logger.warn(`Failed to fetch service category: ${err}`);
      return categoryId;
    }
  }

  // ── Helper: enrich booking with service name ──────────────────────────────
  private async enrichBooking(booking: Record<string, unknown>) {
    const serviceCategoryName = await this.fetchServiceCategoryName(
      booking.serviceCategoryId as string,
    );
    return { ...booking, serviceCategoryName };
  }

  // ── Helper: enrich multiple bookings ──────────────────────────────────────
  private async enrichBookings(bookings: Record<string, unknown>[]) {
    return Promise.all(bookings.map((b) => this.enrichBooking(b)));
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
        technicianId: dto.preferredTechnicianId ?? null,
        serviceCategoryId: dto.serviceCategoryId,
        problemDescription: dto.problemDescription,
        location: dto.location,
        preferredSchedule: new Date(dto.preferredSchedule),
        imageUrls: dto.imageUrls ?? [],
        status: 'PENDING',
        idempotencyKey: dto.idempotencyKey,
      },
    });

    this.bookingsCounter.inc();
    this.activeBookingsGauge.inc();
    // Publish event (notification-service event-consumer handles notifications)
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

    // Notify all admins of the new booking
    this.adminNotif
      .notify({
        type: 'BOOKING',
        subject: '📋 New Booking Created',
        body: `A customer has created a new ${dto.serviceCategoryId} booking in ${dto.location}. Log in to the admin portal to manage it.`,
      })
      .catch(() => {}); // fire-and-forget

    return booking;
  }

  // ── Customer: update a PENDING booking ───────────────────────────────────
  async updateBooking(id: string, customerId: string, dto: UpdateBookingDto) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    if (b.customerId !== customerId) throw new ForbiddenException();
    if (b.status !== 'PENDING')
      throw new BadRequestException('BOOKING_NOT_EDITABLE: only PENDING bookings can be updated');
    return this.prisma.booking.update({
      where: { id },
      data: {
        ...(dto.problemDescription && { problemDescription: dto.problemDescription }),
        ...(dto.location && { location: dto.location }),
        ...(dto.preferredSchedule && { preferredSchedule: new Date(dto.preferredSchedule) }),
        ...(dto.imageUrls !== undefined && { imageUrls: dto.imageUrls }),
      },
    });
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
    return this.enrichBooking(b);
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

    // Publish event (notification-service handles notifications)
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

    // Publish event (notification-service handles notifications)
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

    // Auto-trigger payment for completed bookings
    if (newStatus === 'COMPLETED') {
      this.triggerPayment(id).catch(() => {
        /* silent — payment-service logs its own errors */
      });
    }

    // Publish event (notification-service handles notifications)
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
  async findOpen(technicianId: string, specialization?: string, secondarySkills?: string[]) {
    const allBookings = await this.prisma.booking.findMany({
      where: {
        status: { in: ['PENDING', 'CONFIRMED'] },
        OR: [{ technicianId: null }, { technicianId: technicianId }],
      },
      orderBy: [{ technicianId: 'desc' }, { createdAt: 'asc' }],
    });

    // If technician has a specialization, sort matching bookings first
    if (specialization) {
      const skills = [specialization, ...(secondarySkills ?? [])].map((s) => s.toLowerCase());
      const matched = allBookings.filter((b) =>
        skills.some(
          (s) =>
            b.serviceCategoryId.toLowerCase().includes(s) ||
            s.includes(b.serviceCategoryId.toLowerCase()),
        ),
      );
      const unmatched = allBookings.filter((b) => !matched.find((m) => m.id === b.id));
      return this.enrichBookings([...matched, ...unmatched]);
    }

    return this.enrichBookings(allBookings);
  }

  // ── Technician: self-accept a booking (first-come, first-served) ──────────
  async selfAccept(bookingId: string, technicianId: string) {
    const b = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');

    // Only PENDING or CONFIRMED bookings with no technician yet
    if (!['PENDING', 'CONFIRMED'].includes(b.status))
      throw new BadRequestException(`BOOKING_NOT_AVAILABLE: status is ${b.status}`);

    // Allow if: (a) no technician assigned yet, or (b) this IS the preferred technician
    if (b.technicianId && b.technicianId !== technicianId)
      throw new BadRequestException('BOOKING_ALREADY_ASSIGNED');

    // Verify the technician is eligible
    try {
      const res = await firstValueFrom(
        this.http.get(`${this.tvUrl}/api/v1/verification/eligibility/${technicianId}`),
      );
      if (!res.data?.eligible) {
        throw new BadRequestException(res.data?.reason ?? 'TECHNICIAN_NOT_ELIGIBLE');
      }
    } catch (e: unknown) {
      if (e instanceof BadRequestException) throw e;
      throw new BadRequestException('CANNOT_VERIFY_TECHNICIAN_ELIGIBILITY');
    }

    // Atomic update — only succeeds if still available (race condition protection)
    const updated = await this.prisma.booking.updateMany({
      where: {
        id: bookingId,
        status: { in: ['PENDING', 'CONFIRMED'] },
        OR: [
          { technicianId: null },
          { technicianId: technicianId }, // preferred technician accepting their own booking
        ],
      },
      data: { status: 'ASSIGNED', technicianId },
    });

    if (updated.count === 0)
      throw new BadRequestException('BOOKING_ALREADY_TAKEN — another technician accepted first');

    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });

    // Auto-create job in job-service
    this.createJobRecord(bookingId, technicianId).catch(() => {});

    // Publish event (notification-service handles notifications)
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
    const bookings = await this.prisma.booking.findMany({ orderBy: { createdAt: 'desc' } });
    return this.enrichBookings(bookings);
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

  // ── #3 List with filter + pagination ─────────────────────────────────────
  async findAllFiltered(
    customerId: string,
    opts: {
      status?: string;
      page?: number;
      limit?: number;
      service?: string;
    },
  ) {
    const page = Math.max(1, opts.page ?? 1);
    const limit = Math.min(50, opts.limit ?? 20);
    const skip = (page - 1) * limit;

    const where: Prisma.BookingWhereInput = { customerId };
    if (opts.status) where.status = opts.status;
    if (opts.service) where.serviceCategoryId = { contains: opts.service, mode: 'insensitive' };

    const [bookings, total] = await Promise.all([
      this.prisma.booking.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: limit }),
      this.prisma.booking.count({ where }),
    ]);
    return { data: bookings, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ── #7 Booking stats for customer dashboard ───────────────────────────────
  async getStats(customerId: string) {
    const bookings = await this.prisma.booking.findMany({
      where: { customerId },
      select: { status: true },
    });
    const counts: Record<string, number> = {
      total: bookings.length,
      PENDING: 0,
      CONFIRMED: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    };
    for (const b of bookings) counts[b.status] = (counts[b.status] ?? 0) + 1;
    return counts;
  }

  // ── #2 Reschedule request (customer proposes, technician responds) ─────────
  async requestReschedule(bookingId: string, customerId: string, proposedTime: string) {
    const b = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    if (b.customerId !== customerId) throw new ForbiddenException();
    if (!['ASSIGNED', 'IN_PROGRESS'].includes(b.status))
      throw new BadRequestException(
        'RESCHEDULE_NOT_ALLOWED: booking must be ASSIGNED or IN_PROGRESS',
      );

    return this.prisma.booking.update({
      where: { id: bookingId },
      data: {
        rescheduleRequestedAt: new Date(),
        rescheduleProposedTime: new Date(proposedTime),
        rescheduleStatus: 'PENDING_RESCHEDULE',
      },
    });
  }

  async respondReschedule(bookingId: string, technicianId: string, accept: boolean) {
    const b = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!b) throw new NotFoundException('BOOKING_NOT_FOUND');
    if (b.technicianId !== technicianId) throw new ForbiddenException();
    if (b.rescheduleStatus !== 'PENDING_RESCHEDULE')
      throw new BadRequestException('NO_PENDING_RESCHEDULE');

    const data: { rescheduleStatus: string; preferredSchedule?: Date } = {
      rescheduleStatus: accept ? 'ACCEPTED' : 'DECLINED',
    };
    // If accepted, update the preferredSchedule to the proposed time
    if (accept && b.rescheduleProposedTime) {
      data.preferredSchedule = b.rescheduleProposedTime;
    }
    return this.prisma.booking.update({ where: { id: bookingId }, data });
  }
}
