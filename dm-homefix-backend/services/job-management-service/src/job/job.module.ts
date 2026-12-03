import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JobService } from './job.service';
import { JobController, JobInternalController } from './job.controller';
import { NotificationClient } from './notification.client';
import { BookingClient } from './booking.client';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    HttpModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (c: ConfigService) => ({ secret: c.get('JWT_ACCESS_SECRET') }),
      inject: [ConfigService],
    }),
  ],
  controllers: [JobController, JobInternalController],
  providers: [JobService, NotificationClient, BookingClient, JwtStrategy],
})
export class JobModule {}
