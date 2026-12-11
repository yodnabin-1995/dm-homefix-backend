import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateQuoteDto } from './dto/create-quote.dto';
import { NotificationClient } from './notification.client';
import { BookingClient } from './booking.client';
import { AccountClient } from './account.client';
import { JobClient } from './job.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import {
  QUOTE_EVENTS,
  QuoteSubmittedEvent,
  QuoteAcceptedEvent,
} from '@app/contracts/events/quote.events';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class QuoteService {
  constructor(
    private prisma: PrismaService,
    private notif: NotificationClient,
    private bookingClient: BookingClient,
    private accountClient: AccountClient,
    private jobClient: JobClient,
    private events: EventPublisher,
  ) {}

  async createQuote(technicianId: string, dto: CreateQuoteDto) {
    // Check if technician already has a PENDING quote for this booking
    const existing = await this.prisma.quote.findFirst({
      where: { bookingId: dto.bookingId, technicianId, status: 'PENDING' },
    });
    if (existing) {
      throw new BadRequestException('QUOTE_ALREADY_SUBMITTED');
    }

    const quote = await this.prisma.quote.create({
      data: {
        id: uuidv4(),
        bookingId: dto.bookingId,
        technicianId,
        amountMinorUnits: dto.amountMinorUnits,
        currency: dto.currency,
        description: dto.description,
        validUntil: new Date(dto.validUntil),
        terms: dto.terms,
        status: 'PENDING',
      },
    });

    // Notify customer that a technician submitted a quote
    const booking = await this.bookingClient.getBooking(dto.bookingId);
    if (booking?.customerId) {
      const amount = (dto.amountMinorUnits / 100).toFixed(2);
      await this.notif.send({
        recipientId: booking.customerId,
        type: 'BOOKING',
        subject: 'New Quote Received',
        body: `A technician submitted a quote of ${amount} ${dto.currency} for your ${booking.serviceCategoryId} booking. Review and accept it from your bookings page.`,
      });
    }

    // Publish event
    this.events.publish({
      eventId: uuidv4(),
      eventType: QUOTE_EVENTS.SUBMITTED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      quoteId: quote.id,
      bookingId: dto.bookingId,
      technicianId,
      amountMinorUnits: dto.amountMinorUnits,
      currency: dto.currency,
    } satisfies QuoteSubmittedEvent);

    return quote;
  }

  async getQuotesForBooking(bookingId: string) {
    const quotes = await this.prisma.quote.findMany({
      where: { bookingId },
      orderBy: { createdAt: 'desc' },
    });

    // Enrich each quote with technician profile + live completed job count (fetch in parallel)
    return Promise.all(
      quotes.map(async (quote: { technicianId: string; [key: string]: unknown }) => {
        const [profile, completedJobs] = await Promise.all([
          this.accountClient.getTechnicianProfile(quote.technicianId),
          this.jobClient.getCompletedJobCount(quote.technicianId),
        ]);
        return {
          ...quote,
          technician: profile
            ? {
                firstName: profile.firstName,
                lastName: profile.lastName,
                avatarUrl: profile.avatarUrl ?? null,
                avgRating: profile.avgRating ?? null,
                totalJobs: completedJobs,
              }
            : null,
        };
      }),
    );
  }

  async getTechnicianQuote(bookingId: string, technicianId: string) {
    const quote = await this.prisma.quote.findFirst({
      where: { bookingId, technicianId },
      orderBy: { createdAt: 'desc' },
    });
    return quote; // Returns the most recent quote regardless of status
  }

  async getQuote(id: string) {
    const q = await this.prisma.quote.findUnique({ where: { id } });
    if (!q) throw new NotFoundException('QUOTE_NOT_FOUND');
    return q;
  }

  async updateQuote(id: string, technicianId: string, dto: CreateQuoteDto) {
    const q = await this.getQuote(id);
    if (q.technicianId !== technicianId) throw new BadRequestException('NOT_YOUR_QUOTE');
    if (q.status !== 'PENDING') throw new BadRequestException('QUOTE_NOT_PENDING');

    const updated = await this.prisma.quote.update({
      where: { id },
      data: {
        amountMinorUnits: dto.amountMinorUnits,
        currency: dto.currency,
        description: dto.description,
        validUntil: new Date(dto.validUntil),
        terms: dto.terms,
      },
    });

    // Notify customer that the quote was updated
    const booking = await this.bookingClient.getBooking(q.bookingId);
    if (booking?.customerId) {
      const amount = (dto.amountMinorUnits / 100).toFixed(2);
      await this.notif.send({
        recipientId: booking.customerId,
        type: 'BOOKING',
        subject: 'Quote Updated',
        body: `A technician updated their quote to ${amount} ${dto.currency} for your ${booking.serviceCategoryId} booking.`,
      });
    }

    return updated;
  }

  async acceptQuote(id: string, customerId?: string) {
    const q = await this.getQuote(id);
    if (q.status !== 'PENDING') throw new BadRequestException('QUOTE_NOT_PENDING');
    if (new Date(q.validUntil) < new Date()) throw new BadRequestException('QUOTE_EXPIRED');

    // Fetch other PENDING quotes BEFORE declining them so we have their technicianIds
    const otherQuotes = await this.prisma.quote.findMany({
      where: { bookingId: q.bookingId, id: { not: id }, status: 'PENDING' },
      select: { id: true, technicianId: true },
    });

    // Decline all other quotes for the same booking
    await this.prisma.quote.updateMany({
      where: { bookingId: q.bookingId, id: { not: id } },
      data: { status: 'DECLINED' },
    });

    const accepted = await this.prisma.quote.update({
      where: { id },
      data: { status: 'ACCEPTED', acceptedAt: new Date() },
    });

    // ── Side effects: assign booking + create job ─────────────────────────
    const booking = await this.bookingClient.getBooking(q.bookingId);

    // Sync booking status to CONFIRMED then trigger assignment via internal endpoint
    await this.bookingClient.assignTechnician(q.bookingId, q.technicianId);

    // Create job record in job-management-service
    await this.bookingClient.createJob(q.bookingId, q.technicianId);

    // Notify customer — quote accepted, technician assigned
    const recipientId = customerId ?? booking?.customerId;
    if (recipientId) {
      const amount = (q.amountMinorUnits / 100).toFixed(2);
      await this.notif.send({
        recipientId,
        type: 'BOOKING',
        subject: 'Quote Accepted — Technician Assigned',
        body: `You accepted a quote of ${amount} ${q.currency}. The technician has been assigned and will contact you soon.`,
      });
    }

    // Notify the ACCEPTED technician
    await this.notif.send({
      recipientId: q.technicianId,
      type: 'JOB',
      subject: '🎉 Your Quote Was Accepted',
      body: `Great news! Your quote of ${(q.amountMinorUnits / 100).toFixed(2)} ${q.currency} was accepted for the ${booking?.serviceCategoryId ?? ''} booking. A job has been created — check your Jobs page now.`,
    });

    // Notify every OTHER technician whose quote was auto-declined
    await Promise.all(
      otherQuotes.map((other) =>
        this.notif.send({
          recipientId: other.technicianId,
          type: 'JOB',
          subject: 'Quote Not Selected',
          body: `The customer has accepted another technician's quote for the ${booking?.serviceCategoryId ?? ''} booking. Your quote was not selected this time. Keep browsing open jobs!`,
        }),
      ),
    );

    // Publish event
    this.events.publish({
      eventId: uuidv4(),
      eventType: QUOTE_EVENTS.ACCEPTED,
      eventVersion: '1.0',
      occurredAt: new Date().toISOString(),
      quoteId: id,
      bookingId: q.bookingId,
    } satisfies QuoteAcceptedEvent);

    return accepted;
  }

  async declineQuote(id: string) {
    const q = await this.getQuote(id);
    if (q.status !== 'PENDING') throw new BadRequestException('QUOTE_NOT_PENDING');

    const declined = await this.prisma.quote.update({
      where: { id },
      data: { status: 'DECLINED' },
    });

    // Notify technician their quote was declined
    await this.notif.send({
      recipientId: q.technicianId,
      type: 'JOB',
      subject: 'Quote Declined',
      body: `Your quote was declined by the customer. You can submit another quote if appropriate.`,
    });

    return declined;
  }
}
