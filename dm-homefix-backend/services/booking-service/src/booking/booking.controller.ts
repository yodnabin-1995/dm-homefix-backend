import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
  Req,
  ParseUUIDPipe,
  Headers,
  UnauthorizedException,
  Query,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
  ApiBody,
  ApiQuery,
  ApiConsumes,
} from '@nestjs/swagger';
import { BookingService } from './booking.service';
import { BookingStorageService } from './booking-storage.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { UpdateBookingDto } from './dto/update-booking.dto';
import { RescheduleRequestDto } from './dto/reschedule.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsString, IsBoolean } from 'class-validator';
import { Type } from 'class-transformer';

class UpdateStatusDto {
  @IsString()
  @IsIn(['CONFIRMED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])
  status: string;
}

class RescheduleResponseDto {
  @IsBoolean()
  @Type(() => Boolean)
  accept: boolean;
}

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'];

@ApiTags('bookings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('bookings')
export class BookingController {
  constructor(
    private svc: BookingService,
    private storage: BookingStorageService,
    private config: ConfigService,
  ) {}

  // ── Create ─────────────────────────────────────────────────────────────────
  @Post()
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Create a booking request' })
  create(@Req() req: { user: { sub: string; role: string } }, @Body() dto: CreateBookingDto) {
    return this.svc.create(req.user.sub, dto);
  }

  // ── List (filtered + paginated) ────────────────────────────────────────────
  @Get()
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'List my bookings (filter by status/service, paginated)' })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'service', required: false })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  findAll(
    @Req() req: { user: { sub: string; role: string } },
    @Query('status') status?: string,
    @Query('service') service?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.findAllFiltered(req.user.sub, {
      status,
      service,
      page: page ? parseInt(page, 10) : 1,
      limit: limit ? parseInt(limit, 10) : 20,
    });
  }

  // ── Stats ──────────────────────────────────────────────────────────────────
  @Get('stats')
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Customer: booking counts per status' })
  getStats(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.getStats(req.user.sub);
  }

  // ── Upload problem photo ───────────────────────────────────────────────────
  @Post('upload-image')
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Upload a problem photo; returns public URL' })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_SIZE } }))
  async uploadImage(
    @Req() req: { user: { sub: string; role: string } },
    @UploadedFile() file: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('No file provided. Field name must be "image".');
    if (!ALLOWED_IMAGE_MIME.includes(file.mimetype))
      throw new BadRequestException('Only JPEG, PNG, and WebP images are allowed.');
    const url = await this.storage.uploadImage(req.user.sub, file.buffer, file.mimetype);
    return { url };
  }

  // ── Open jobs (technician) ─────────────────────────────────────────────────
  @Get('open')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: browse open bookings' })
  findOpen(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.findOpen(req.user.sub);
  }

  // ── Admin list ─────────────────────────────────────────────────────────────
  @Get('admin')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: list all bookings' })
  adminList() {
    return this.svc.adminList();
  }

  // ── Technician assigned jobs ───────────────────────────────────────────────
  @Get('my-jobs')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: list bookings assigned to me' })
  myJobs(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.findByTechnician(req.user.sub);
  }

  // ── Get one ────────────────────────────────────────────────────────────────
  @Get(':id')
  @Roles('CUSTOMER', 'ADMIN', 'TECHNICIAN')
  @ApiOperation({ summary: 'Get booking by ID' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.findOne(id, req.user.sub, req.user.role);
  }

  // ── Self-accept (technician) ───────────────────────────────────────────────
  @Patch(':id/accept')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: self-accept an open booking' })
  accept(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.selfAccept(id, req.user.sub);
  }

  // ── Cancel ─────────────────────────────────────────────────────────────────
  @Patch(':id/cancel')
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Cancel a booking' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.cancel(id, req.user.sub);
  }

  // ── Update PENDING booking ─────────────────────────────────────────────────
  @Patch(':id')
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Customer: update a PENDING booking' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
    @Body() dto: UpdateBookingDto,
  ) {
    return this.svc.updateBooking(id, req.user.sub, dto);
  }

  // ── Admin assign ───────────────────────────────────────────────────────────
  @Patch(':id/assign/:technicianId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: assign verified technician' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('technicianId', ParseUUIDPipe) tid: string,
  ) {
    return this.svc.assignTechnician(id, tid);
  }

  // ── Status update ──────────────────────────────────────────────────────────
  @Patch(':id/status')
  @Roles('ADMIN', 'TECHNICIAN')
  @ApiOperation({ summary: 'Update booking status' })
  @ApiBody({ type: UpdateStatusDto })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateStatusDto,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.updateStatus(id, body.status, req.user.sub, req.user.role);
  }

  // ── Reschedule request (customer) ─────────────────────────────────────────
  @Post(':id/reschedule')
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Customer: propose a new time for ASSIGNED booking' })
  requestReschedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
    @Body() dto: RescheduleRequestDto,
  ) {
    return this.svc.requestReschedule(id, req.user.sub, dto.proposedTime);
  }

  // ── Reschedule response (technician) ──────────────────────────────────────
  @Patch(':id/reschedule/respond')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: accept or decline reschedule request' })
  respondReschedule(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
    @Body() body: RescheduleResponseDto,
  ) {
    return this.svc.respondReschedule(id, req.user.sub, body.accept);
  }
}

/** ── Internal endpoints ── */
@ApiTags('bookings-internal')
@Controller('bookings')
export class BookingInternalController {
  constructor(
    private svc: BookingService,
    private config: ConfigService,
  ) {}

  private assertInternal(key: string | undefined) {
    const expected = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    if (key !== expected) throw new UnauthorizedException('INVALID_INTERNAL_KEY');
  }

  @Get(':id/internal')
  @ApiOperation({ summary: 'Internal: get booking details for other services' })
  getInternal(@Param('id', ParseUUIDPipe) id: string, @Headers('x-internal-service') key: string) {
    this.assertInternal(key);
    return this.svc.getInternal(id);
  }

  @Patch(':id/internal-status')
  @ApiOperation({ summary: 'Internal: sync booking status from job-service' })
  syncStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateStatusDto,
    @Headers('x-internal-service') key: string,
  ) {
    this.assertInternal(key);
    return this.svc.syncStatusFromJob(id, body.status);
  }
}
