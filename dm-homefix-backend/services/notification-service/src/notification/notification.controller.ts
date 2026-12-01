import { Controller, Get, Post, Patch, Delete, Body, Param, UseGuards, Req, Headers, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { NotificationService } from './notification.service';
import { SendNotificationDto } from './dto/send-notification.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';
import { Roles } from './decorators/roles.decorator';
import { ConfigService } from '@nestjs/config';

/** Internal endpoint — no JWT, called by other microservices */
@ApiTags('notifications-internal')
@Controller('notifications')
export class InternalNotificationController {
  constructor(
    private svc: NotificationService,
    private config: ConfigService,
  ) {}

  @Post('internal')
  @ApiOperation({ summary: 'Internal: send notification from another microservice' })
  sendInternal(
    @Headers('x-internal-service') serviceKey: string,
    @Body() dto: SendNotificationDto,
  ) {
    const expected = this.config.get('INTERNAL_SERVICE_KEY', 'dm-homefix-internal');
    if (serviceKey !== expected) throw new UnauthorizedException('Invalid internal service key');
    return this.svc.send(dto);
  }
}

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('notifications')
export class NotificationController {
  constructor(
    private svc: NotificationService,
    private config: ConfigService,
  ) {}

  /** Admin: send a notification to any user */
  @Post()
  @Roles('ADMIN')
  @ApiOperation({ summary: 'Admin: send a notification' })
  send(@Body() dto: SendNotificationDto) {
    return this.svc.send(dto);
  }

  /** Get all notifications for the logged-in user */
  @Get('my')
  @ApiOperation({ summary: 'Get my notifications (newest first)' })
  mine(@Req() req: { user: { sub: string } }) {
    return this.svc.getForRecipient(req.user.sub);
  }

  /** Get unread notification count for badge display */
  @Get('my/unread-count')
  @ApiOperation({ summary: 'Get unread notification count' })
  unreadCount(@Req() req: { user: { sub: string } }) {
    return this.svc.getUnreadCount(req.user.sub);
  }

  /** Mark a single notification as read */
  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark a notification as read' })
  markRead(
    @Param('id') id: string,
    @Req() req: { user: { sub: string } },
  ) {
    return this.svc.markRead(id, req.user.sub);
  }

  /** Mark all notifications as read */
  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAllRead(@Req() req: { user: { sub: string } }) {
    return this.svc.markAllRead(req.user.sub);
  }

  /** Delete a single notification */
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a notification' })
  deleteOne(
    @Param('id') id: string,
    @Req() req: { user: { sub: string } },
  ) {
    return this.svc.deleteOne(id, req.user.sub);
  }

  /** Delete all notifications for the logged-in user */
  @Delete()
  @ApiOperation({ summary: 'Delete all my notifications' })
  deleteAll(@Req() req: { user: { sub: string } }) {
    return this.svc.deleteAll(req.user.sub);
  }
}
