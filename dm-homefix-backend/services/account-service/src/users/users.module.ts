import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { MulterModule } from '@nestjs/platform-express';
import { UsersService } from './users.service';
import { JobClient } from './job.client';
import { ReviewClient } from './review.client';
import { UsersController, AdminUsersController, TechnicianProfileController } from './users.controller';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    StorageModule,
    MulterModule.register({}),
    HttpModule,
  ],
  controllers: [UsersController, AdminUsersController, TechnicianProfileController],
  providers: [UsersService, JobClient, ReviewClient],
  exports: [UsersService],
})
export class UsersModule {}
