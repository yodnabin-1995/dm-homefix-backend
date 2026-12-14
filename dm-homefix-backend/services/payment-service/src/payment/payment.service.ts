import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MockPaymentAdapter } from './adapters/mock-payment.adapter';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { NotificationClient } from './notification.client';
import { BookingClient } from './booking.client';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import { PAYMENT_EVENTS, PaymentStatusChangedEvent } from '@app/contracts/events/payment.events';
import { v4 as uuidv4 } from 'uuid';
import { register, Counter } from 'prom-client';

@Injectable()
export class PaymentService {
  private paymentsCounter!: Counter<string>;
  constructor(
    private prisma: PrismaService,
    private adapter: MockPaymentAdapter,
    private notif: NotificationClient,
    private bookingClient: BookingClient,
    private events: EventPublisher,
  ) {
    this.paymentsCounter = register.getSingleMetric(
      'dmhomefix_payments_total_amount',
    ) as Counter<string>;
    this.paymentsCounter = register.getSingleMetric(
      'dmhomefix_payments_total_amount',
    ) as Counter<string>;
  }

  async initiate(dto: InitiatePaymentDto) {
    const { providerRef } = await this.adapter.initiatePayment(
      dto.bookingId,
      dto.amountMinorUnits,
      dto.currency,
    );

    const payment = await this.prisma.payment.create({
      data: {
        id: uuidv4(),
        bookingId: dto.bookingId,
        amountMinorUnits: dto.amountMinorUnits,
        currency: dto.currency,
        status: 'INITIATED',
        providerRef,
      },
    });

    // Notify customer payment has been initiated
    const booking = await this.bookingClient.getBooking(dto.bookingId);
    if (booking?.customerId) {
      const amount = (dto.amountMinorUnits / 100).toFixed(2);
      await this.notif.send({
        recipientId: booking.customerId,
        type: 'PAYMENT',
        subject: 'Payment Initiated',
        body: `Payment of ${amount} ${dto.currency} has been initiated for your ${booking.serviceCategoryId} service.`,
      });
    }

    return payment;
  }

  /** Called internally when a booking is completed — auto-initiates a mock payment */
  async initiateForCompletedBooking(bookingId: string): Promise<void> {
    // Check no payment already exists for this booking
    const existing = await this.prisma.payment.findFirst({ where: { bookingId } });
    if (existing) return; // idempotent

    const booking = await this.bookingClient.getBooking(bookingId);
    if (!booking) return;

    // Default amount: 50000 minor units (500 ETB) — replace with quote-accepted amount in production
    const amountMinorUnits = 50000;
    const currency = 'ETB';

    const { providerRef } = await this.adapter.initiatePayment(
      bookingId,
      amountMinorUnits,
      currency,
    );
    const payment = await this.prisma.payment.create({
      data: {
        id: uuidv4(),
        bookingId,
        amountMinorUnits,
        currency,
        status: 'INITIATED',
        providerRef,
      },
    });

    // For mock environment: immediately mark as SUCCESSFUL
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: { status: 'SUCCESSFUL' },
    });
    this.paymentsCounter.inc();

    // Notify customer
    if (booking.customerId) {
      await this.notif.send({
        recipientId: booking.customerId,
        type: 'PAYMENT',
        subject: 'Payment Processed',
        body: `Your payment of ${(amountMinorUnits / 100).toFixed(2)} ${currency} for the ${booking.serviceCategoryId} service has been processed successfully.`,
      });
    }

    // Notify technician they will be paid
    if (booking.technicianId) {
      await this.notif.send({
        recipientId: booking.technicianId,
        type: 'PAYMENT',
        subject: 'Payment Received for Completed Job',
        body: `Payment has been received for your completed ${booking.serviceCategoryId} job.`,
      });
    }
  }

  async getByBooking(bookingId: string) {
    return this.prisma.payment.findMany({ where: { bookingId }, orderBy: { createdAt: 'desc' } });
  }

  async getOne(id: string) {
    const p = await this.prisma.payment.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('PAYMENT_NOT_FOUND');
    return p;
  }

  async listAll() {
    return this.prisma.payment.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async handleWebhook(payload: unknown) {
    const result = await this.adapter.processWebhook(payload);
    const payment = await this.prisma.payment.findFirst({
      where: { providerRef: result.providerRef },
    });
    if (payment) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: result.status },
      });

      // Publish event
      this.events.publish({
        eventId: uuidv4(),
        eventType: PAYMENT_EVENTS.STATUS_CHANGED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        paymentId: payment.id,
        bookingId: payment.bookingId,
        newStatus: result.status,
      } satisfies PaymentStatusChangedEvent);

      // Notify on successful/failed webhook
      const booking = await this.bookingClient.getBooking(payment.bookingId);
      if (booking?.customerId) {
        const amount = (payment.amountMinorUnits / 100).toFixed(2);
        if (result.status === 'SUCCESSFUL') {
          await this.notif.send({
            recipientId: booking.customerId,
            type: 'PAYMENT',
            subject: 'Payment Successful',
            body: `Your payment of ${amount} ${payment.currency} was successful.`,
          });
        } else if (result.status === 'FAILED') {
          await this.notif.send({
            recipientId: booking.customerId,
            type: 'PAYMENT',
            subject: 'Payment Failed',
            body: `Your payment of ${amount} ${payment.currency} failed. Please try again.`,
          });
        }
      }
    }
    return { received: true };
  }
}
