import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateApplicationDto } from './dto/create-application.dto';
import { ReviewDecisionDto } from './dto/review-decision.dto';
import { EventPublisherService } from './events/event-publisher.service';
import { NotificationClient } from './notification.client';
import { AdminNotifier } from './admin-notifier';
import { v4 as uuidv4 } from 'uuid';
import axios from 'axios';
import { ConfigService } from '@nestjs/config';

const ALLOWED: Record<string, string[]> = {
  DRAFT: ['PENDING_REVIEW'],
  PENDING_REVIEW: ['APPROVED', 'REJECTED', 'INFORMATION_REQUESTED'],
  INFORMATION_REQUESTED: ['RESUBMITTED', 'APPROVED', 'REJECTED'],
  RESUBMITTED: ['APPROVED', 'REJECTED', 'INFORMATION_REQUESTED'],
  APPROVED: ['SUSPENDED', 'REVOKED'],
  SUSPENDED: ['APPROVED', 'REVOKED'],
};

@Injectable()
export class VerificationService {
  constructor(
    private prisma: PrismaService,
    private events: EventPublisherService,
    private notif: NotificationClient,
    private adminNotif: AdminNotifier,
    private config: ConfigService,
  ) {}

  async createApplication(technicianId: string, dto: CreateApplicationDto) {
    const existing = await this.prisma.verificationApplication.findFirst({
      where: { technicianId, status: { notIn: ['REJECTED', 'REVOKED'] } },
    });
    if (existing) throw new BadRequestException('ACTIVE_APPLICATION_EXISTS');

    return this.prisma.verificationApplication.create({
      data: {
        id: uuidv4(),
        technicianId,
        status: 'DRAFT',
        bio: dto.bio,
        experienceYears: dto.experienceYears,
        serviceCategories: dto.serviceCategories,
        serviceArea: dto.serviceArea,
        phoneNumber: dto.phoneNumber,
        nationalIdUrl: dto.nationalIdUrl,
        nationalIdFrontUrl: dto.nationalIdFrontUrl,
        nationalIdBackUrl: dto.nationalIdBackUrl,
        certificateUrl: dto.certificateUrl,
        profilePhotoUrl: dto.profilePhotoUrl,
        documentRefs: dto.documentRefs ?? [],
      },
    });
  }

  async submitApplication(applicationId: string, technicianId: string) {
    const app = await this.getOwned(applicationId, technicianId);
    this.guard(app.status, 'PENDING_REVIEW');
    const updated = await this.prisma.verificationApplication.update({
      where: { id: applicationId },
      data: { status: 'PENDING_REVIEW', submittedAt: new Date() },
    });
    await this.events.publishSubmitted(applicationId, technicianId);

    // Notify technician that submission was received
    await this.notif.send({
      recipientId: technicianId,
      type: 'SYSTEM',
      subject: 'Verification Application Submitted',
      body: 'Your verification application has been submitted and is now under admin review. You will be notified of the decision within 1–2 business days.',
    });

    // Notify all admins that a new verification needs review
    await this.adminNotif.notify({
      type: 'VERIFICATION',
      subject: '🔔 New Verification Application',
      body: `A technician has submitted a new verification application and is awaiting your review. Log in to the admin portal to review it.`,
    });

    return updated;
  }

  async resubmitApplication(
    applicationId: string,
    technicianId: string,
    dto: CreateApplicationDto,
  ) {
    const app = await this.getOwned(applicationId, technicianId);
    this.guard(app.status, 'RESUBMITTED');
    return this.prisma.verificationApplication.update({
      where: { id: applicationId },
      data: {
        status: 'RESUBMITTED',
        bio: dto.bio,
        experienceYears: dto.experienceYears,
        serviceCategories: dto.serviceCategories,
        serviceArea: dto.serviceArea,
        phoneNumber: dto.phoneNumber,
        nationalIdUrl: dto.nationalIdUrl,
        nationalIdFrontUrl: dto.nationalIdFrontUrl,
        nationalIdBackUrl: dto.nationalIdBackUrl,
        certificateUrl: dto.certificateUrl,
        profilePhotoUrl: dto.profilePhotoUrl,
        documentRefs: dto.documentRefs ?? [],
        updatedAt: new Date(),
      },
    });
    // Notify admins of resubmission
    await this.adminNotif.notify({
      type: 'VERIFICATION',
      subject: '🔄 Verification Resubmitted',
      body: 'A technician has resubmitted their verification application with updated information. Please review it in the admin portal.',
    });
  }

  async reviewApplication(applicationId: string, adminId: string, dto: ReviewDecisionDto) {
    const app = await this.prisma.verificationApplication.findUnique({
      where: { id: applicationId },
    });
    if (!app) throw new NotFoundException('APPLICATION_NOT_FOUND');
    this.guard(app.status, dto.decision);

    const updated = await this.prisma.verificationApplication.update({
      where: { id: applicationId },
      data: {
        status: dto.decision,
        reviewedAt: new Date(),
        adminNotes: dto.reason,
        rejectionReason: dto.decision === 'REJECTED' ? dto.reason : undefined,
      },
    });

    await this.prisma.reviewDecision.create({
      data: { id: uuidv4(), applicationId, adminId, decision: dto.decision, reason: dto.reason },
    });

    // ── If APPROVED: activate the technician account AND set initial trust score ──
    if (dto.decision === 'APPROVED') {
      try {
        const accountServiceUrl = this.config.get('ACCOUNT_SERVICE_URL', 'http://localhost:3001');
        await axios.patch(
          `${accountServiceUrl}/api/v1/admin/users/${app.technicianId}/activate`,
          {},
          { headers: { 'x-internal-service': 'tv-service' } },
        );
        // Set baseline trust score: 40 pts for verified badge
        await axios.patch(
          `${accountServiceUrl}/api/v1/admin/users/${app.technicianId}/trust-score`,
          {},
          { headers: { 'x-internal-service': 'tv-service' } },
        );
      } catch (err) {
        console.error('[VerificationService] Failed to activate/score account:', err);
      }
    }

    // ── If REJECTED or SUSPENDED: suspend the account ──
    if (dto.decision === 'REJECTED' || dto.decision === 'REVOKED') {
      try {
        const accountServiceUrl = this.config.get('ACCOUNT_SERVICE_URL', 'http://localhost:3001');
        await axios.patch(
          `${accountServiceUrl}/api/v1/admin/users/${app.technicianId}/suspend`,
          {},
          { headers: { 'x-internal-service': 'tv-service' } },
        );
      } catch (err) {
        console.error('[VerificationService] Failed to suspend account:', err);
      }
    }

    await this.events.publishDecision(
      applicationId,
      app.technicianId,
      adminId,
      dto.decision,
      dto.reason,
    );

    // Notify technician of the decision
    const notifMap: Record<string, { subject: string; body: string }> = {
      APPROVED: {
        subject: "🎉 Verification Approved — You're Now Verified!",
        body: 'Congratulations! Your verification application has been approved. Your account is now active and customers can find and book your services. Start browsing open jobs!',
      },
      REJECTED: {
        subject: 'Verification Application Not Approved',
        body: `Your verification application was not approved.${dto.reason ? ` Reason: ${dto.reason}` : ''} You may submit a new application addressing the issues mentioned.`,
      },
      INFORMATION_REQUESTED: {
        subject: 'Additional Information Required for Verification',
        body: `The admin has reviewed your application and needs more information.${dto.reason ? ` Details: ${dto.reason}` : ''} Please log in and resubmit your application with the requested information.`,
      },
      SUSPENDED: {
        subject: 'Verification Suspended',
        body: `Your verification has been temporarily suspended.${dto.reason ? ` Reason: ${dto.reason}` : ''} Please contact support for assistance.`,
      },
      REVOKED: {
        subject: 'Verification Revoked',
        body: `Your verification has been revoked.${dto.reason ? ` Reason: ${dto.reason}` : ''} Please contact support for further information.`,
      },
    };

    const notifContent = notifMap[dto.decision];
    if (notifContent) {
      await this.notif.send({
        recipientId: app.technicianId,
        type: 'SYSTEM',
        subject: notifContent.subject,
        body: notifContent.body,
      });
    }

    return updated;
  }

  async getApplication(applicationId: string) {
    const app = await this.prisma.verificationApplication.findUnique({
      where: { id: applicationId },
      include: { decisions: { orderBy: { createdAt: 'desc' } } },
    });
    if (!app) throw new NotFoundException('APPLICATION_NOT_FOUND');
    return app;
  }

  async getMyApplications(technicianId: string) {
    return this.prisma.verificationApplication.findMany({
      where: { technicianId },
      include: { decisions: { orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listPending() {
    return this.prisma.verificationApplication.findMany({
      where: { status: { in: ['PENDING_REVIEW', 'RESUBMITTED'] } },
      orderBy: { submittedAt: 'asc' },
    });
  }

  async listAll() {
    return this.prisma.verificationApplication.findMany({
      include: { decisions: { orderBy: { createdAt: 'desc' } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async checkEligibility(technicianId: string) {
    const app = await this.prisma.verificationApplication.findFirst({
      where: { technicianId },
      orderBy: { createdAt: 'desc' },
    });
    const eligible = app?.status === 'APPROVED';
    const reasonMap: Record<string, string> = {
      SUSPENDED: 'Your verification is currently suspended. Contact support.',
      REJECTED: 'Your verification application was rejected. Please reapply.',
      REVOKED: 'Your verification has been revoked. Contact support.',
      PENDING_REVIEW: 'Your verification application is still under review.',
      RESUBMITTED: 'Your resubmitted application is still under review.',
      INFORMATION_REQUESTED: 'Additional information was requested for your application.',
      DRAFT: 'You have not submitted a verification application yet.',
    };
    return {
      eligible,
      status: app?.status ?? null,
      reason: eligible
        ? null
        : (reasonMap[app?.status ?? ''] ?? 'Verification required before accepting bookings.'),
    };
  }

  private async getOwned(id: string, technicianId: string) {
    const app = await this.prisma.verificationApplication.findUnique({ where: { id } });
    if (!app) throw new NotFoundException('APPLICATION_NOT_FOUND');
    if (app.technicianId !== technicianId) throw new ForbiddenException('NOT_YOUR_APPLICATION');
    return app;
  }

  private guard(from: string, to: string) {
    if (!(ALLOWED[from] ?? []).includes(to))
      throw new BadRequestException(`INVALID_TRANSITION: ${from} -> ${to}`);
  }
}
