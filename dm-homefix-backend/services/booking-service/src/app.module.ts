import { Module } from '@nestjs/common';
import { MetricsModule } from '@app/observability';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';
import { PrismaModule } from './prisma/prisma.module';
import { BookingModule } from './booking/booking.module';
import { MatchingModule } from './matching/matching.module';
import { HealthModule } from './health/health.module';
import { EventPublisherModule } from '@app/contracts/rabbitmq/event-publisher.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
        PORT: Joi.number().default(3004),
        DATABASE_URL: Joi.string().required(),
        JWT_ACCESS_SECRET: Joi.string().required(),
        RABBITMQ_URL: Joi.string().default('amqp://guest:guest@localhost:5672'),
        TECHNICIAN_VERIFICATION_SERVICE_URL: Joi.string().default('http://localhost:3002'),
        NOTIFICATION_SERVICE_URL: Joi.string().default('http://localhost:3009'),
        PAYMENT_SERVICE_URL: Joi.string().default('http://localhost:3007'),
        JOB_MANAGEMENT_SERVICE_URL: Joi.string().default('http://localhost:3006'),
        INTERNAL_SERVICE_KEY: Joi.string().default('dm-homefix-internal'),
        ACCOUNT_SERVICE_URL: Joi.string().default('http://account-service:3001'),
      }),
    }),
    EventPublisherModule,
    PrismaModule,
    BookingModule,
    MatchingModule,
    MetricsModule,
    HealthModule,
  ],
})
export class AppModule {}
