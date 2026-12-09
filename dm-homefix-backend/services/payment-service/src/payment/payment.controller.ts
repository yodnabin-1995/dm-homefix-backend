import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  ParseUUIDPipe,
  Headers,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PaymentService } from './payment.service';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { ConfigService } from '@nestjs/config';

@ApiTags('payments')
@Controller('payments')
export class PaymentController {
  constructor(
    private svc: PaymentService,
    private config: ConfigService,
  ) {}

  @Post()
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('CUSTOMER', 'ADMIN')
  @ApiOperation({ summary: 'Initiate a payment' })
  initiate(@Body() dto: InitiatePaymentDto) {
    return this.svc.initiate(dto);
  }

  @Get('admin')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: list all payments' })
  adminList() {
    return this.svc.listAll();
  }

  @Get('booking/:bookingId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('CUSTOMER', 'ADMIN', 'TECHNICIAN')
  @ApiOperation({ summary: 'Get payments for a booking' })
  byBooking(@Param('bookingId', ParseUUIDPipe) id: string) {
    return this.svc.getByBooking(id);
  }

  @Get(':id')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN', 'CUSTOMER')
  @ApiOperation({ summary: 'Get payment by ID' })
  getOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getOne(id);
  }

  @Post('webhook')
  @ApiOperation({ summary: 'Payment provider webhook (no auth — provider calls this)' })
  webhook(@Body() body: unknown) {
    return this.svc.handleWebhook(body);
  }

  @Post('internal/trigger/:bookingId')
  @ApiOperation({ summary: 'Internal: auto-trigger payment on booking completion' })
  triggerForBooking(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Headers('x-internal-service') key: string,
  ) {
    const expected = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    if (key !== expected) throw new UnauthorizedException('INVALID_INTERNAL_KEY');
    return this.svc.initiateForCompletedBooking(bookingId);
  }

  @Get('internal/booking/:bookingId')
  @ApiOperation({ summary: 'Internal: get payment for a booking (no JWT required)' })
  internalByBooking(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @Headers('x-internal-service') key: string,
  ) {
    const expected = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    if (key !== expected) throw new UnauthorizedException('INVALID_INTERNAL_KEY');
    return this.svc.getByBooking(bookingId);
  }
}
