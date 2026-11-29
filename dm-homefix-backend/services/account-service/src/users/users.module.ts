import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { UsersService } from './users.service';
import { UsersController, AdminUsersController, TechnicianProfileController } from './users.controller';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    StorageModule,
    MulterModule.register({}),
  ],
  controllers: [UsersController, AdminUsersController, TechnicianProfileController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
