import {
  Controller, Get, Post, Patch, Body, Param,
  UseGuards, Req, ParseUUIDPipe, Headers, UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags, ApiBody } from '@nestjs/swagger';
import { BookingService } from './booking.service';
import { CreateBookingDto } from './dto/create-booking.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsString } from 'class-validator';

class UpdateStatusDto {
  @IsString() @IsIn(['CONFIRMED','ASSIGNED','IN_PROGRESS','COMPLETED','CANCELLED'])
  status: string;
}

@ApiTags('bookings')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('bookings')
export class BookingController {
  constructor(private svc: BookingService, private config: ConfigService) {}

  @Post()
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Create a booking request' })
  create(@Req() req: { user: { sub: string; role: string } }, @Body() dto: CreateBookingDto) {
    return this.svc.create(req.user.sub, dto);
  }

  @Get()
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'List my bookings' })
  findAll(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.findAll(req.user.sub);
  }

  @Get('open')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: browse open bookings available to accept' })
  findOpen(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.findOpen(req.user.sub);
  }

  @Patch(':id/accept')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: self-accept an open booking (first-come, first-served)' })
  accept(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.selfAccept(id, req.user.sub);
  }

  @Get('admin')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: list all bookings' })
  adminList() {
    return this.svc.adminList();
  }

  @Get('my-jobs')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: list bookings assigned to me' })
  myJobs(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.findByTechnician(req.user.sub);
  }

  @Get(':id')
  @Roles('CUSTOMER', 'ADMIN', 'TECHNICIAN')
  @ApiOperation({ summary: 'Get booking by ID' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.findOne(id, req.user.sub, req.user.role);
  }

  @Patch(':id/cancel')
  @Roles('CUSTOMER')
  @ApiOperation({ summary: 'Cancel a booking' })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
  ) {
    return this.svc.cancel(id, req.user.sub);
  }

  @Patch(':id/assign/:technicianId')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: assign verified technician' })
  assign(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('technicianId', ParseUUIDPipe) tid: string,
  ) {
    return this.svc.assignTechnician(id, tid);
  }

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
}

/** ── Internal endpoints (called by other services, not exposed via public JWT) ── */
@ApiTags('bookings-internal')
@Controller('bookings')
export class BookingInternalController {
  constructor(private svc: BookingService, private config: ConfigService) {}

  private assertInternal(key: string | undefined) {
    const expected = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    if (key !== expected) throw new UnauthorizedException('INVALID_INTERNAL_KEY');
  }

  @Get(':id/internal')
  @ApiOperation({ summary: 'Internal: get booking details for other services' })
  getInternal(
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-internal-service') key: string,
  ) {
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
