import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqplib from 'amqplib';
import { NotificationService } from './notification.service';

const ROUTING_KEYS = [
  'booking.created',
  'booking.cancelled',
  'booking.assigned',
  'booking.status_changed',
  'job.status_changed',
  'quote.submitted',
  'quote.accepted',
  'payment.status_changed',
  'review.submitted',
];

const EXCHANGE = 'dm.homefix.events';
const QUEUE = 'notification.queue';

@Injectable()
export class EventConsumerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventConsumerService.name);
  private conn: amqplib.ChannelModel | null = null;
  private ch: amqplib.Channel | null = null;
  private readonly url: string;

  constructor(
    private config: ConfigService,
    private notif: NotificationService,
  ) {
    this.url = config.get('RABBITMQ_URL', 'amqp://guest:guest@localhost:5672');
  }

  async onModuleInit() {
    await this.connect();
  }

  async onModuleDestroy() {
    try {
      await this.ch?.close();
    } catch {
      /* ignore */
    }
    try {
      await this.conn?.close();
    } catch {
      /* ignore */
    }
  }

  private async connect(retries = 10): Promise<void> {
    for (let i = 0; i < retries; i++) {
      try {
        this.conn = await amqplib.connect(this.url);
        this.ch = await this.conn.createChannel();

        await this.ch.assertExchange(EXCHANGE, 'topic', { durable: true });
        await this.ch.assertQueue(QUEUE, { durable: true });
        for (const key of ROUTING_KEYS) {
          await this.ch.bindQueue(QUEUE, EXCHANGE, key);
        }
        this.ch.prefetch(1);

        const ch = this.ch; // local ref for closure
        await ch.consume(QUEUE, async (msg) => {
          if (!msg) return;
          try {
            const event = JSON.parse(msg.content.toString()) as Record<string, unknown>;
            await this.handleEvent(event);
            ch.ack(msg);
          } catch (err) {
            this.logger.error(`Failed to process event: ${err}`);
            ch.nack(msg, false, false);
          }
        });

        this.logger.log(`RabbitMQ consumer connected — listening on queue "${QUEUE}"`);

        this.conn.on('close', () => {
          this.logger.warn('RabbitMQ connection closed — reconnecting...');
          setTimeout(() => this.connect(), 5000);
        });
        this.conn.on('error', (err: Error) => {
          this.logger.warn(`RabbitMQ error: ${err.message}`);
        });
        return;
      } catch (err) {
        this.logger.warn(`RabbitMQ connect attempt ${i + 1}/${retries} failed: ${err}`);
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
    this.logger.error('Could not connect to RabbitMQ — notification consumer inactive');
  }

  // ── Event router ─────────────────────────────────────────────────────────
  private async handleEvent(event: Record<string, unknown>): Promise<void> {
    const type = event.eventType as string;
    this.logger.debug(`Handling event: ${type}`);

    switch (type) {
      case 'booking.created':
        await this.send(
          event.customerId as string,
          'BOOKING',
          'Booking Received',
          `Your booking for ${event.serviceCategoryId} has been received. We will assign a technician shortly.`,
        );
        break;

      case 'booking.cancelled':
        await this.send(
          event.customerId as string,
          'BOOKING',
          'Booking Cancelled',
          `Your ${event.serviceCategoryId} booking has been cancelled.`,
        );
        if (event.technicianId) {
          await this.send(
            event.technicianId as string,
            'JOB',
            'Booking Cancelled',
            `A customer cancelled their ${event.serviceCategoryId} booking. No action needed.`,
          );
        }
        break;

      case 'booking.assigned':
        await this.send(
          event.customerId as string,
          'BOOKING',
          'Technician Assigned',
          `A verified technician has been assigned to your ${event.serviceCategoryId} booking.`,
        );
        await this.send(
          event.technicianId as string,
          'JOB',
          'New Job Assigned',
          `You have a new ${event.serviceCategoryId} job at ${event.location}. Check your jobs page.`,
        );
        break;

      case 'booking.status_changed':
        if (event.newStatus === 'CONFIRMED') {
          await this.send(
            event.customerId as string,
            'BOOKING',
            'Booking Confirmed',
            `Your ${event.serviceCategoryId} booking is confirmed. We're finding the best technician.`,
          );
        }
        break;

      case 'job.status_changed':
        if (event.newStatus === 'COMPLETED' && event.customerId) {
          await this.send(
            event.customerId as string,
            'JOB',
            'Service Completed ✓',
            'Your service has been completed. Please rate your experience.',
          );
        }
        break;

      case 'review.submitted':
        await this.send(
          event.technicianId as string,
          'REVIEW',
          `You received a ${event.rating}★ review`,
          `A customer rated your service ${event.rating} out of 5 stars.`,
        );
        break;

      case 'payment.status_changed':
        this.logger.log(`Payment ${event.paymentId} → ${event.newStatus}`);
        break;

      default:
        this.logger.debug(`No handler for event type: ${type}`);
    }
  }

  private async send(recipientId: string, type: string, subject: string, body: string) {
    try {
      await this.notif.send({
        recipientId,
        type,
        subject,
        body,
        channel: 'in-app',
        language: 'en',
      });
    } catch (err) {
      this.logger.warn(`Notification send failed for ${recipientId}: ${err}`);
    }
  }
}
