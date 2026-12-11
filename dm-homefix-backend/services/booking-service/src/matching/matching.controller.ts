import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { MatchingService } from './matching.service';
import { JwtAuthGuard } from '../booking/guards/jwt-auth.guard';
import { RolesGuard } from '../booking/guards/roles.guard';
import { Roles } from '../booking/decorators/roles.decorator';

@ApiTags('matching')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('matching')
export class MatchingController {
  constructor(private svc: MatchingService) {}

  @Get('technicians')
  @Roles('CUSTOMER', 'ADMIN')
  @ApiOperation({ summary: 'Find and rank technicians for a booking based on service, availability, rating, trust score and experience' })
  @ApiQuery({ name: 'serviceCategory', required: true,  description: 'e.g. Plumbing, Electrical, Carpentry' })
  @ApiQuery({ name: 'location',        required: true,  description: 'Customer location e.g. Kebele 05, Debre Markos' })
  @ApiQuery({ name: 'bookingId',       required: false, description: 'If provided, marks technicians who already submitted a quote' })
  @ApiQuery({ name: 'page',            required: false, type: Number })
  @ApiQuery({ name: 'limit',           required: false, type: Number })
  findMatches(
    @Query('serviceCategory') serviceCategory: string,
    @Query('location')        location: string,
    @Query('bookingId')       bookingId?: string,
    @Query('page')            page?: string,
    @Query('limit')           limit?: string,
  ) {
    return this.svc.findMatches({
      serviceCategory,
      location,
      bookingId,
      page:  page  ? parseInt(page,  10) : 1,
      limit: limit ? parseInt(limit, 10) : 20,
    });
  }
}
