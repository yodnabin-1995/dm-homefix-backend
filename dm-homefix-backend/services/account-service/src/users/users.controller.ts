import {
  Controller, Get, Patch, Post, Delete, Body, UseGuards, Req,
  UseInterceptors, UploadedFile, BadRequestException, Param, Query,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags, ApiConsumes, ApiQuery } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AccountStatus } from '@prisma/client';

const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE = 5 * 1024 * 1024; // 5 MB

@ApiTags('profile')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('profile')
export class UsersController {
  constructor(private usersService: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Get current user profile' })
  getProfile(@Req() req: { user: { sub: string } }) {
    return this.usersService.getProfile(req.user.sub);
  }

  @Patch()
  @ApiOperation({ summary: 'Update current user profile' })
  updateProfile(
    @Req() req: { user: { sub: string } },
    @Body() dto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(req.user.sub, dto);
  }

  @Post('avatar')
  @ApiOperation({ summary: 'Upload profile avatar (JPEG/PNG/WebP, max 5 MB)' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('avatar', { limits: { fileSize: MAX_SIZE } }))
  async uploadAvatar(
    @Req() req: { user: { sub: string } },
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('No file provided. Field name must be "avatar".');
    }
    if (!ALLOWED_MIME.includes(file.mimetype)) {
      throw new BadRequestException('Only JPEG, PNG, and WebP images are allowed.');
    }
    return this.usersService.uploadAvatar(req.user.sub, file);
  }

  @Delete('avatar')
  @ApiOperation({ summary: 'Remove profile avatar (resets to initials)' })
  removeAvatar(@Req() req: { user: { sub: string } }) {
    return this.usersService.removeAvatar(req.user.sub);
  }
}

// ── Public technician profiles (no auth required) ──────────────────────────
@ApiTags('technicians')
@Controller('technicians')
export class TechnicianProfileController {
  constructor(private usersService: UsersService) {}

  // NOTE: specific routes must be before :id wildcard
  @Get()
  @ApiOperation({ summary: 'Public: list active technicians' })
  @ApiQuery({ name: 'search',         required: false })
  @ApiQuery({ name: 'specialization', required: false })
  listTechnicians(
    @Query('search')         search?: string,
    @Query('specialization') specialization?: string,
  ) {
    return this.usersService.listTechnicians(search, specialization);
  }

  @Get(':id/profile')
  @ApiOperation({ summary: 'Get public technician profile' })
  getTechProfile(@Param('id') id: string) {
    return this.usersService.getTechnicianProfile(id);
  }
}

// ── Admin endpoints ──────────────────────────────────────────────────────────
@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('admin/users')
export class AdminUsersController {
  constructor(private usersService: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'List all users (admin)' })
  @ApiQuery({ name: 'role', required: false, enum: ['CUSTOMER', 'TECHNICIAN', 'ADMIN'] })
  listUsers(@Query('role') role?: string) {
    return this.usersService.findAll(role);
  }

  @Patch(':id/activate')
  @ApiOperation({ summary: 'Activate a user account' })
  activateUser(@Param('id') id: string) {
    return this.usersService.setStatus(id, AccountStatus.ACTIVE);
  }

  @Patch(':id/suspend')
  @ApiOperation({ summary: 'Suspend a user account' })
  suspendUser(@Param('id') id: string) {
    return this.usersService.setStatus(id, AccountStatus.SUSPENDED);
  }

  @Patch(':id/deactivate')
  @ApiOperation({ summary: 'Deactivate a user account' })
  deactivateUser(@Param('id') id: string) {
    return this.usersService.setStatus(id, AccountStatus.DEACTIVATED);
  }

  @Patch(':id/trust-score')
  @ApiOperation({ summary: 'Set trust score for a verified technician' })
  setTrustScore(@Param('id') id: string) {
    // Called by tv-service after approval — sets baseline verified score (40)
    return this.usersService.updateTrustScore(id, 0, 0, true);
  }

  @Get('pending-review')
  @ApiOperation({ summary: 'List technicians pending admin review' })
  pendingReview() {
    return this.usersService.findAll('TECHNICIAN');
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a user account' })
  deleteUser(@Param('id') id: string) {
    return this.usersService.deleteAccount(id);
  }
}
