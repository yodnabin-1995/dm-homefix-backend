import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateComplaintDto } from './dto/create-complaint.dto';
import { AdminNotifier } from './admin-notifier';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class ComplaintService {
  constructor(
    private prisma: PrismaService,
    private adminNotif: AdminNotifier,
  ) {}

  async create(customerId: string, dto: CreateComplaintDto) {
    const complaint = await this.prisma.complaint.create({
      data: {
        id: uuidv4(),
        bookingId: dto.bookingId,
        customerId,
        subject: dto.subject,
        description: dto.description,
        status: 'OPEN',
      },
    });

    // Notify all admins of the new complaint
    this.adminNotif.notify({
      type: 'SYSTEM',
      subject: '⚠️ New Customer Complaint',
      body: `A customer has submitted a complaint: "${dto.subject}". Log in to the admin portal to review and resolve it.`,
    }).catch(() => {});

    return complaint;
  }

  async findAll() {
    return this.prisma.complaint.findMany({ orderBy: { createdAt: 'desc' } });
  }

  async findOne(id: string) {
    const c = await this.prisma.complaint.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('COMPLAINT_NOT_FOUND');
    return c;
  }

  async updateStatus(id: string, status: string, adminId: string, resolution?: string) {
    await this.findOne(id);
    return this.prisma.complaint.update({
      where: { id },
      data: {
        status,
        resolution,
        resolvedBy: adminId,
        resolvedAt: ['RESOLVED', 'CLOSED'].includes(status) ? new Date() : undefined,
      },
    });
  }
}
