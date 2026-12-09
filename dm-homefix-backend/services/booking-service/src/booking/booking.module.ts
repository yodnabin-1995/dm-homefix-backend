import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { HttpModule } from '@nestjs/axios';
import { MulterModule } from '@nestjs/platform-express';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BookingService } from './booking.service';
import { BookingStorageService } from './booking-storage.service';
import { AdminNotifier } from './admin-notifier';
import { BookingController, BookingInternalController } from './booking.controller';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    HttpModule,
    MulterModule.register({}),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (c: ConfigService) => ({ secret: c.get('JWT_ACCESS_SECRET') }),
      inject: [ConfigService],
    }),
  ],
  controllers: [BookingController, BookingInternalController],
  providers: [BookingService, BookingStorageService, AdminNotifier, JwtStrategy],
})
export class BookingModule {}
