import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqplib from 'amqplib';

const EXCHANGE = 'dm.homefix.events';

/**
 * Lightweight RabbitMQ publisher — shared by all business services.
 * Publishes domain events to the topic exchange.
 * Routing key = eventType field.
 * Never throws — a failed publish is logged and swallowed so it never
 * blocks the calling service's HTTP response.
 */
@Injectable()
export class EventPublisher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventPublisher.name);
  // amqplib v0.10+ returns ChannelModel from connect()
  private conn: amqplib.ChannelModel | null = null;
  private ch: amqplib.Channel | null = null;
  private readonly url: string;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private config: ConfigService) {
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

  private async connect(retries = 5): Promise<void> {
    for (let i = 0; i < retries; i++) {
      try {
        this.conn = await amqplib.connect(this.url);
        this.ch = await this.conn.createChannel();
        await this.ch.assertExchange(EXCHANGE, 'topic', { durable: true });
        this.logger.log(`RabbitMQ publisher connected — exchange "${EXCHANGE}" ready`);

        this.conn.on('error', (err: Error) => {
          this.logger.warn(`RabbitMQ connection error: ${err.message}`);
          this.scheduleReconnect();
        });
        this.conn.on('close', () => {
          this.logger.warn('RabbitMQ connection closed — reconnecting...');
          this.scheduleReconnect();
        });
        return;
      } catch (err) {
        this.logger.warn(`RabbitMQ connect attempt ${i + 1}/${retries} failed: ${err}`);
        await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
      }
    }
    this.logger.error('Could not connect to RabbitMQ after retries — events will be dropped');
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      this.conn = null;
      this.ch = null;
      await this.connect();
    }, 5000);
  }

  /**
   * Fire-and-forget publish. Never throws.
   */
  publish(event: { eventType: string; [key: string]: unknown }): void {
    if (!this.ch) {
      this.logger.warn(`RabbitMQ not ready — dropping event: ${event.eventType}`);
      return;
    }
    try {
      const payload = Buffer.from(JSON.stringify(event));
      this.ch.publish(EXCHANGE, event.eventType, payload, {
        persistent: true,
        contentType: 'application/json',
        timestamp: Date.now(),
      });
      this.logger.debug(`Published: ${event.eventType}`);
    } catch (err) {
      this.logger.warn(`Failed to publish ${event.eventType}: ${err}`);
    }
  }
}
