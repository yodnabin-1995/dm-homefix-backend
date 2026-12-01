import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { MockNotificationAdapter } from './adapters/mock-notification.adapter';
import { SendNotificationDto } from './dto/send-notification.dto';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class NotificationService {
  constructor(
    private prisma: PrismaService,
    private adapter: MockNotificationAdapter,
  ) {}

  async send(dto: SendNotificationDto) {
    await this.adapter.send(dto.recipientId, dto.channel, dto.language, dto.subject, dto.body);
    return this.prisma.notification.create({
      data: {
        id: uuidv4(),
        recipientId: dto.recipientId,
        channel: dto.channel,
        language: dto.language,
        type: dto.type ?? 'GENERAL',
        subject: dto.subject,
        body: dto.body,
        status: 'SENT',
        read: false,
      },
    });
  }

  async getForRecipient(recipientId: string) {
    return this.prisma.notification.findMany({
      where: { recipientId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getUnreadCount(recipientId: string): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({
      where: { recipientId, read: false },
    });
    return { count };
  }

  async markRead(id: string, recipientId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id } });
    if (!notif) throw new NotFoundException('Notification not found');
    if (notif.recipientId !== recipientId) throw new NotFoundException('Notification not found');
    return this.prisma.notification.update({
      where: { id },
      data: { read: true },
    });
  }

  async markAllRead(recipientId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { recipientId, read: false },
      data: { read: true },
    });
    return { updated: result.count };
  }

  async deleteOne(id: string, recipientId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id } });
    if (!notif) throw new NotFoundException('Notification not found');
    if (notif.recipientId !== recipientId) throw new NotFoundException('Notification not found');
    await this.prisma.notification.delete({ where: { id } });
    return { deleted: true };
  }

  async deleteAll(recipientId: string) {
    const result = await this.prisma.notification.deleteMany({ where: { recipientId } });
    return { deleted: result.count };
  }
}
