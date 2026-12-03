import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';
import { PrismaModule } from './prisma/prisma.module';
import { QuoteModule } from './quote/quote.module';
import { HealthModule } from './health/health.module';
import { EventPublisherModule } from '@app/contracts/rabbitmq/event-publisher.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV:                   Joi.string().valid('development', 'production', 'test').default('development'),
        PORT:                       Joi.number().default(3005),
        DATABASE_URL:               Joi.string().required(),
        JWT_ACCESS_SECRET:          Joi.string().required(),
        RABBITMQ_URL:               Joi.string().default('amqp://guest:guest@localhost:5672'),
        NOTIFICATION_SERVICE_URL:   Joi.string().default('http://localhost:3009'),
        BOOKING_SERVICE_URL:        Joi.string().default('http://localhost:3004'),
        JOB_MANAGEMENT_SERVICE_URL: Joi.string().default('http://localhost:3006'),
        INTERNAL_SERVICE_KEY:       Joi.string().default('dm-homefix-internal'),
      }),
    }),
    EventPublisherModule,
    PrismaModule,
    QuoteModule,
    HealthModule,
  ],
})
export class AppModule {}
