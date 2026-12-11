import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ReviewService } from './review.service';
import { ReviewController } from './review.controller';
import { ComplaintService } from './complaint.service';
import { ComplaintController } from './complaint.controller';
import { JobClient } from './job.client';
import { AdminNotifier } from './admin-notifier';
import { JwtStrategy } from './strategies/jwt.strategy';
import { EventPublisherModule } from '@app/contracts/rabbitmq/event-publisher.module';

@Module({
  imports: [
    HttpModule,
    EventPublisherModule,
    JwtModule.registerAsync({
      imports:    [ConfigModule],
      useFactory: (c: ConfigService) => ({ secret: c.get('JWT_ACCESS_SECRET') }),
      inject:     [ConfigService],
    }),
  ],
  controllers: [ReviewController, ComplaintController],
  providers:   [ReviewService, ComplaintService, JobClient, AdminNotifier, JwtStrategy],
})
export class ReviewModule {}
