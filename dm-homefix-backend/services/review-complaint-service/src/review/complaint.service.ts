import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { EventPublisher } from '@app/contracts/rabbitmq/event-publisher.service';
import { COMPLAINT_EVENTS, ComplaintResolvedEvent } from '@app/contracts/events/complaint.events';
import { CreateComplaintDto } from './dto/create-complaint.dto';
import { AdminNotifier } from './admin-notifier';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class ComplaintService {
  constructor(
    private prisma: PrismaService,
    private events: EventPublisher,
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

    this.adminNotif
      .notify({
        type: 'SYSTEM',
        subject: '⚠️ New Customer Complaint',
        body: `A customer has submitted a complaint: "${dto.subject}". Log in to the admin portal to review and resolve it.`,
      })
      .catch(() => {});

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

  async updateStatus(
    id: string,
    status: string,
    adminId: string,
    resolution?: string,
    outcome?: 'UPHELD' | 'DISMISSED',
  ) {
    const complaint = await this.findOne(id);

    // Enforce outcome is provided when resolving
    if (status === 'RESOLVED' && !outcome) {
      throw new BadRequestException(
        'outcome (UPHELD or DISMISSED) is required when resolving a complaint',
      );
    }

    const updated = await this.prisma.complaint.update({
      where: { id },
      data: {
        status,
        outcome: outcome ?? null,
        resolution: resolution ?? null,
        resolvedBy: adminId,
        resolvedAt: ['RESOLVED', 'CLOSED'].includes(status) ? new Date() : undefined,
      },
    });

    // Publish complaint.resolved event so Trust Score Engine can act
    if (status === 'RESOLVED' && outcome) {
      this.events.publish({
        eventId: uuidv4(),
        eventType: COMPLAINT_EVENTS.RESOLVED,
        eventVersion: '1.0',
        occurredAt: new Date().toISOString(),
        complaintId: id,
        bookingId: complaint.bookingId,
        customerId: complaint.customerId,
        technicianId: (complaint as { technicianId?: string }).technicianId ?? null,
        outcome,
      } satisfies ComplaintResolvedEvent);
    }

    return updated;
  }
}
