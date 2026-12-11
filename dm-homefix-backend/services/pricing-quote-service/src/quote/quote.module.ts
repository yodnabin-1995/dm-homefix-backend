import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { HttpModule } from '@nestjs/axios';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { QuoteService } from './quote.service';
import { QuoteController } from './quote.controller';
import { NotificationClient } from './notification.client';
import { BookingClient } from './booking.client';
import { AccountClient } from './account.client';
import { JobClient } from './job.client';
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
  controllers: [QuoteController],
  providers: [
    QuoteService,
    NotificationClient,
    BookingClient,
    AccountClient,
    JobClient,
    JwtStrategy,
  ],
})
export class QuoteModule {}
