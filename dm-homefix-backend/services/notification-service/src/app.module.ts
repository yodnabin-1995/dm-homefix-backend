import { Module } from '@nestjs/common';
import { MetricsModule } from '@app/observability';
import { ConfigModule } from '@nestjs/config';
import * as Joi from 'joi';
import { PrismaModule } from './prisma/prisma.module';
import { NotificationModule } from './notification/notification.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: Joi.object({
        NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
        PORT: Joi.number().default(3009),
        DATABASE_URL: Joi.string().required(),
        JWT_ACCESS_SECRET: Joi.string().required(),
        NOTIFICATION_CHANNEL: Joi.string().valid('mock', 'email', 'sms').default('mock'),
        RABBITMQ_URL: Joi.string().default('amqp://guest:guest@localhost:5672'),
        INTERNAL_SERVICE_KEY: Joi.string().default('dm-homefix-internal'),
      }),
    }),
    PrismaModule,
    NotificationModule,
    MetricsModule,
    HealthModule,
  ],
})
export class AppModule {}
