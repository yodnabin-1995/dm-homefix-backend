import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateQuoteDto } from './dto/create-quote.dto';
import { NotificationClient } from './notification.client';
import { BookingClient } from './booking.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import { QUOTE_EVENTS, QuoteSubmittedEvent, QuoteAcceptedEvent } from '@app/contracts/events/quote.events';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class QuoteService {
  constructor(
    private prisma: PrismaService,
    private notif: NotificationClient,
    private bookingClient: BookingClient,
    private events: EventPublisher,
  ) {}

  async createQuote(technicianId: string, dto: CreateQuoteDto) {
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
      eventId:          uuidv4(),
      eventType:        QUOTE_EVENTS.SUBMITTED,
      eventVersion:     '1.0',
      occurredAt:       new Date().toISOString(),
      quoteId:          quote.id,
      bookingId:        dto.bookingId,
      technicianId,
      amountMinorUnits: dto.amountMinorUnits,
      currency:         dto.currency,
    } satisfies QuoteSubmittedEvent);

    return quote;
  }

  async getQuotesForBooking(bookingId: string) {
    return this.prisma.quote.findMany({ where: { bookingId }, orderBy: { createdAt: 'desc' } });
  }

  async getQuote(id: string) {
    const q = await this.prisma.quote.findUnique({ where: { id } });
    if (!q) throw new NotFoundException('QUOTE_NOT_FOUND');
    return q;
  }

  async acceptQuote(id: string, customerId?: string) {
    const q = await this.getQuote(id);
    if (q.status !== 'PENDING') throw new BadRequestException('QUOTE_NOT_PENDING');
    if (new Date(q.validUntil) < new Date()) throw new BadRequestException('QUOTE_EXPIRED');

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

    // Notify technician — their quote was accepted
    await this.notif.send({
      recipientId: q.technicianId,
      type: 'JOB',
      subject: 'Your Quote Was Accepted',
      body: `Your quote was accepted for the ${booking?.serviceCategoryId ?? ''} booking. A job has been created for you — check your jobs page.`,
    });

    // Publish event
    this.events.publish({
      eventId:      uuidv4(),
      eventType:    QUOTE_EVENTS.ACCEPTED,
      eventVersion: '1.0',
      occurredAt:   new Date().toISOString(),
      quoteId:      id,
      bookingId:    q.bookingId,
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
