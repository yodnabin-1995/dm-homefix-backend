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
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JobService } from './job.service';
import { CreateJobDto } from './dto/create-job.dto';
import { UpdateJobStatusDto } from './dto/update-job-status.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { ConfigService } from '@nestjs/config';

@ApiTags('jobs')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('jobs')
export class JobController {
  constructor(
    private svc: JobService,
    private config: ConfigService,
  ) {}

  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: create job from assigned booking' })
  create(@Body() dto: CreateJobDto) {
    return this.svc.createJob(dto);
  }

  @Get('admin')
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: list all jobs' })
  adminList() {
    return this.svc.adminList();
  }

  @Get('my')
  @Roles('TECHNICIAN')
  @ApiOperation({ summary: 'Technician: list my jobs' })
  myJobs(@Req() req: { user: { sub: string; role: string } }) {
    return this.svc.getJobsByTechnician(req.user.sub);
  }

  @Get('booking/:bookingId')
  @Roles('TECHNICIAN', 'CUSTOMER', 'ADMIN')
  @ApiOperation({ summary: 'Get job by booking ID (customer needs this for review submission)' })
  getByBooking(@Param('bookingId', ParseUUIDPipe) bookingId: string) {
    return this.svc.getJobByBookingId(bookingId);
  }

  @Get(':id')
  @Roles('TECHNICIAN', 'CUSTOMER', 'ADMIN')
  @ApiOperation({ summary: 'Get job by ID' })
  getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getJob(id);
  }

  @Patch(':id/status')
  @Roles('TECHNICIAN', 'ADMIN')
  @ApiOperation({ summary: 'Update job status' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: { user: { sub: string; role: string } },
    @Body() dto: UpdateJobStatusDto,
  ) {
    return this.svc.updateStatus(id, req.user.sub, req.user.role, dto);
  }
}

/** Internal endpoint — called by quote-service after quote acceptance */
@ApiTags('jobs-internal')
@Controller('jobs')
export class JobInternalController {
  constructor(
    private svc: JobService,
    private config: ConfigService,
  ) {}

  private assertInternal(key: string | undefined) {
    const expected = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    if (key !== expected) throw new UnauthorizedException('INVALID_INTERNAL_KEY');
  }

  @Post('internal')
  @ApiOperation({ summary: 'Internal: create job from quote acceptance' })
  createInternal(@Body() dto: CreateJobDto, @Headers('x-internal-service') key: string) {
    this.assertInternal(key);
    return this.svc.createJob(dto);
  }

  // NOTE: specific routes must be declared BEFORE wildcard (:id) routes
  @Get('internal/technician/:technicianId/stats')
  @ApiOperation({ summary: 'Internal: get completed job count for a technician' })
  async getTechnicianStats(
    @Param('technicianId') technicianId: string,
    @Headers('x-internal-service') key: string,
  ) {
    this.assertInternal(key);
    const completedJobs = await this.svc.getCompletedCountByTechnician(technicianId);
    return { completedJobs };
  }

  @Get('internal/:id')
  @ApiOperation({ summary: 'Internal: get job details for other services' })
  getInternal(@Param('id', ParseUUIDPipe) id: string, @Headers('x-internal-service') key: string) {
    this.assertInternal(key);
    return this.svc.getJob(id);
  }
}
