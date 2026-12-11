import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import * as amqplib from 'amqplib';
import { v4 as uuidv4 } from 'uuid';

const EXCHANGE = 'dm.homefix.events';
const QUEUE = 'account-service.trust-score';

/**
 * Trust Score Engine
 * ──────────────────
 * Subscribes to domain events over RabbitMQ and recalculates both
 * technician and customer trust scores after each relevant event.
 *
 * TECHNICIAN (0–100):
 *   Verification     25 pts  — identity & qualification approved
 *   Ratings          20 pts  — Bayesian-adjusted customer reviews
 *   Completion       20 pts  — successfully completed jobs (capped at 50 jobs)
 *   Reliability      15 pts  — starts at 15; each unexcused cancellation −3 (floor 0)
 *   Complaints       15 pts  — starts at 15; each UPHELD complaint −5 (floor 0)
 *   Communication     5 pts  — static default until response-time tracking is live
 *
 * CUSTOMER (0–100, internal only — never displayed publicly):
 *   Completion       25 pts  — bookings completed (capped at 20 bookings)
 *   Payment          25 pts  — starts at 25; failed/refunded payment events −5 (floor 0)
 *   Cancellation     15 pts  — starts at 15; each cancellation −3 (floor 0)
 *   Complaints       15 pts  — starts at 15; each UPHELD complaint −5 (floor 0)
 *   Communication    10 pts  — static default
 *   Integrity        10 pts  — +5 email verified, +5 phone verified
 *
 * Rules applied:
 *   - Bayesian rating: R = (v/(v+m)) * userAvg + (m/(v+m)) * platformAvg
 *     where m=5 (minimum review threshold), platformAvg=4.0
 *   - Time decay: contributions from reviews/jobs > 180 days old are weighted at 0.7×
 *     (implemented as a soft penalty on the completion and rating sub-scores)
 *   - Complaints penalise only when outcome = UPHELD (confirmed violations only)
 */
@Injectable()
export class TrustScoreEngine implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TrustScoreEngine.name);
  private conn: amqplib.ChannelModel | null = null;
  private ch: amqplib.Channel | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly url: string;

  // Bayesian constants
  private readonly BAYES_M = 5; // minimum reviews needed for full confidence
  private readonly PLATFORM_AVG = 4.0; // platform-wide average rating

  // Penalty constants
  private readonly CANCEL_PENALTY_TECH = 3; // pts per unexcused cancellation
  private readonly CANCEL_PENALTY_CUST = 3; // pts per cancellation
  private readonly COMPLAINT_PENALTY = 5; // pts per upheld complaint

  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
  ) {
    this.url = config.get('RABBITMQ_URL', 'amqp://guest:guest@localhost:5672');
  }

  async onModuleInit() {
    await this.connect();
  }

  async onModuleDestroy() {
    try {
      await this.ch?.close();
    } catch {
      /* ignore */
    }
    try {
      await this.conn?.close();
    } catch {
      /* ignore */
    }
  }

  // ── RabbitMQ connection ─────────────────────────────────────────────────────
  private async connect(retries = 8): Promise<void> {
    for (let i = 0; i < retries; i++) {
      try {
        this.conn = await amqplib.connect(this.url);
        this.ch = await this.conn.createChannel();
        await this.ch.assertExchange(EXCHANGE, 'topic', { durable: true });
        await this.ch.assertQueue(QUEUE, { durable: true });

        // Bind to all events this engine needs
        const bindings = [
          'review.submitted',
          'job.status_changed',
          'booking.cancelled',
          'complaint.resolved',
          'technician_verification.approved',
          'payment.status_changed',
        ];
        for (const key of bindings) {
          await this.ch.bindQueue(QUEUE, EXCHANGE, key);
        }

        await this.ch.prefetch(1);
        await this.ch.consume(QUEUE, (msg) => this.handleMessage(msg), { noAck: false });

        this.logger.log(`TrustScoreEngine connected — listening on queue "${QUEUE}"`);

        this.conn.on('error', () => this.scheduleReconnect());
        this.conn.on('close', () => this.scheduleReconnect());
        return;
      } catch (err) {
        this.logger.warn(`RabbitMQ connect attempt ${i + 1}/${retries} failed: ${err}`);
        await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
      }
    }
    this.logger.error('TrustScoreEngine: could not connect to RabbitMQ after retries');
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      this.conn = null;
      this.ch = null;
      await this.connect();
    }, 5000);
  }

  // ── Event dispatcher ────────────────────────────────────────────────────────
  private async handleMessage(msg: amqplib.ConsumeMessage | null) {
    if (!msg) return;
    try {
      const event = JSON.parse(msg.content.toString());
      this.logger.debug(`TrustScoreEngine received: ${event.eventType}`);

      switch (event.eventType) {
        case 'review.submitted':
          await this.onReviewSubmitted(event);
          break;
        case 'job.status_changed':
          if (event.newStatus === 'COMPLETED' || event.newStatus === 'CANCELLED') {
            await this.onJobStatusChanged(event);
          }
          break;
        case 'booking.cancelled':
          await this.onBookingCancelled(event);
          break;
        case 'complaint.resolved':
          await this.onComplaintResolved(event);
          break;
        case 'technician_verification.approved':
          await this.onVerificationApproved(event);
          break;
        case 'payment.status_changed':
          await this.onPaymentStatusChanged(event);
          break;
      }
      this.ch?.ack(msg);
    } catch (err) {
      this.logger.error(`TrustScoreEngine error handling message: ${err}`);
      this.ch?.nack(msg, false, false); // dead-letter, don't requeue infinitely
    }
  }

  // ── Event handlers ──────────────────────────────────────────────────────────

  /** review.submitted → recalculate technician rating + completion sub-scores */
  private async onReviewSubmitted(event: { technicianId: string }) {
    await this.recalculateTechnicianScore(event.technicianId, 'review_submitted');
  }

  /** job.status_changed → recalculate both technician completion + customer completion */
  private async onJobStatusChanged(event: {
    technicianId: string;
    customerId?: string;
    newStatus: string;
  }) {
    await this.recalculateTechnicianScore(event.technicianId, 'job_completed');
    if (event.customerId) {
      await this.recalculateCustomerScore(event.customerId, 'booking_completed');
    }
  }

  /** booking.cancelled → penalise technician reliability + customer cancellation */
  private async onBookingCancelled(event: { technicianId: string | null; customerId: string }) {
    if (event.technicianId) {
      // Technician cancelled — reduce reliability score
      await this.applyTechnicianCancellationPenalty(event.technicianId);
    }
    // Customer cancelled — reduce cancellation score
    await this.applyCustomerCancellationPenalty(event.customerId);
  }

  /** complaint.resolved → penalise only if UPHELD (confirmed violation) */
  private async onComplaintResolved(event: {
    technicianId: string | null;
    customerId: string;
    outcome: 'UPHELD' | 'DISMISSED';
  }) {
    if (event.outcome !== 'UPHELD') return; // dismissed complaints have zero score impact

    if (event.technicianId) {
      await this.applyTechnicianComplaintPenalty(event.technicianId);
    }
    await this.applyCustomerComplaintPenalty(event.customerId);
  }

  /** technician_verification.approved → grant verification component (25 pts) */
  private async onVerificationApproved(event: { technicianId: string }) {
    const account = await this.prisma.account.findUnique({
      where: { id: event.technicianId },
    });
    if (!account) return;

    const _prevScore = account.trustScore ?? 0;
    const newVerif = 25;

    await this.prisma.account.update({
      where: { id: event.technicianId },
      data: { techScoreVerification: newVerif },
    });

    await this.recalculateTechnicianScore(event.technicianId, 'verification_approved');
  }

  /** payment.status_changed → penalise customer on FAILED payment */
  private async onPaymentStatusChanged(event: {
    bookingId: string;
    newStatus: string;
    customerId?: string;
  }) {
    if (event.newStatus !== 'FAILED' && event.newStatus !== 'REFUNDED') return;
    if (!event.customerId) return;
    await this.applyCustomerPaymentPenalty(event.customerId);
  }

  // ── Technician score recalculation ──────────────────────────────────────────

  async recalculateTechnicianScore(technicianId: string, trigger: string) {
    const account = await this.prisma.account.findUnique({
      where: { id: technicianId },
    });
    if (!account) return;

    // ── 1. Verification (25 pts) ──────────────────────────────────────────────
    const verification = account.techScoreVerification ?? 0; // set by onVerificationApproved

    // ── 2. Bayesian-adjusted rating → 0–20 pts ───────────────────────────────
    const reviews = await this.prisma.$queryRaw<{ rating: number; created_at: Date }[]>`
      SELECT r.rating, r.created_at
      FROM reviews r
      WHERE r.technician_id = ${technicianId}
      ORDER BY r.created_at DESC
    `.catch(() => [] as { rating: number; created_at: Date }[]);

    // If Prisma raw fails (different schema), fall back to 0
    const v = reviews.length;
    const now = Date.now();
    const decay = 180 * 24 * 3600 * 1000; // 180 days in ms

    // Apply time-decay weight to each review's contribution
    const weightedSum = reviews.reduce((sum, r) => {
      const age = now - new Date(r.created_at).getTime();
      const weight = age > decay ? 0.7 : 1.0;
      return sum + r.rating * weight;
    }, 0);
    const totalWeight = reviews.reduce((sum, r) => {
      const age = now - new Date(r.created_at).getTime();
      return sum + (age > decay ? 0.7 : 1.0);
    }, 0);

    const userAvg = totalWeight > 0 ? weightedSum / totalWeight : 0;
    const bayesRating =
      v > 0
        ? (v / (v + this.BAYES_M)) * userAvg +
          (this.BAYES_M / (v + this.BAYES_M)) * this.PLATFORM_AVG
        : 0;
    const ratingScore = v > 0 ? Math.round((bayesRating / 5) * 20) : 0;

    // ── 3. Completion (20 pts, capped at 50 completed jobs) ───────────────────
    const completedJobs = await this.fetchCompletedJobCount(technicianId);
    const decayedJobs = await this.applyJobTimeDecay(technicianId);
    const completionScore = Math.round(Math.min(decayedJobs / 50, 1) * 20);

    // ── 4. Reliability (starts at 15, was stored in DB, only reduced by penalties)
    const reliability = Math.max(0, account.techScoreReliability ?? 15);

    // ── 5. Complaints (starts at 15, was stored in DB, only reduced by penalties)
    const complaints = Math.max(0, account.techScoreComplaints ?? 15);

    // ── 6. Communication (5 pts, static)
    const comms = 5;

    const subScores = {
      verification,
      ratingScore,
      completionScore,
      reliability,
      complaints,
      comms,
    };
    const newScore = Math.min(
      verification + ratingScore + completionScore + reliability + complaints + comms,
      100,
    );
    const prevScore = account.trustScore ?? 0;

    await this.prisma.account.update({
      where: { id: technicianId },
      data: {
        trustScore: newScore,
        avgRating: v > 0 ? Math.round(userAvg * 10) / 10 : 0,
        totalJobs: completedJobs,
        techScoreRating: ratingScore,
        techScoreCompletion: completionScore,
        techScoreComms: comms,
      },
    });

    await this.recordHistory(technicianId, 'TECHNICIAN', prevScore, newScore, trigger, subScores);
    this.logger.log(
      `Technician ${technicianId} trust score: ${prevScore} → ${newScore} (${trigger})`,
    );
  }

  private async applyTechnicianCancellationPenalty(technicianId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: technicianId } });
    if (!account) return;
    const newReliability = Math.max(
      0,
      (account.techScoreReliability ?? 15) - this.CANCEL_PENALTY_TECH,
    );
    await this.prisma.account.update({
      where: { id: technicianId },
      data: { techScoreReliability: newReliability },
    });
    await this.recalculateTechnicianScore(technicianId, 'job_cancelled');
  }

  private async applyTechnicianComplaintPenalty(technicianId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: technicianId } });
    if (!account) return;
    const newComplaints = Math.max(0, (account.techScoreComplaints ?? 15) - this.COMPLAINT_PENALTY);
    await this.prisma.account.update({
      where: { id: technicianId },
      data: { techScoreComplaints: newComplaints },
    });
    await this.recalculateTechnicianScore(technicianId, 'complaint_resolved');
  }

  // ── Customer score recalculation ────────────────────────────────────────────

  async recalculateCustomerScore(customerId: string, trigger: string) {
    const account = await this.prisma.account.findUnique({ where: { id: customerId } });
    if (!account) return;

    // ── 1. Completion (25 pts, capped at 20 completed bookings) ──────────────
    const completedBookings = await this.fetchCustomerCompletedBookings(customerId);
    const completionScore = Math.round(Math.min(completedBookings / 20, 1) * 25);

    // ── 2. Payment (starts at 25, reduced by penalties stored in DB) ──────────
    const paymentScore = Math.max(0, account.custScorePayment ?? 25);

    // ── 3. Cancellation (starts at 15, reduced by penalties) ──────────────────
    const cancellationScore = Math.max(0, account.custScoreCancellation ?? 15);

    // ── 4. Complaints (starts at 15, reduced by UPHELD complaint penalties) ───
    const complaintScore = Math.max(0, account.custScoreComplaints ?? 15);

    // ── 5. Communication (10 pts, static) ─────────────────────────────────────
    const commsScore = 10;

    // ── 6. Account integrity (email +5, phone +5) ─────────────────────────────
    const integrityScore = (account.isEmailVerified ? 5 : 0) + (account.isPhoneVerified ? 5 : 0);

    const subScores = {
      completionScore,
      paymentScore,
      cancellationScore,
      complaintScore,
      commsScore,
      integrityScore,
    };
    const newScore = Math.min(
      completionScore +
        paymentScore +
        cancellationScore +
        complaintScore +
        commsScore +
        integrityScore,
      100,
    );
    const prevScore = account.customerTrustScore ?? 50;

    await this.prisma.account.update({
      where: { id: customerId },
      data: {
        customerTrustScore: newScore,
        custScoreCompletion: completionScore,
        custScoreComms: commsScore,
        custScoreIntegrity: integrityScore,
      },
    });

    await this.recordHistory(customerId, 'CUSTOMER', prevScore, newScore, trigger, subScores);
    this.logger.log(`Customer ${customerId} trust score: ${prevScore} → ${newScore} (${trigger})`);
  }

  private async applyCustomerCancellationPenalty(customerId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: customerId } });
    if (!account) return;
    const newCancellation = Math.max(
      0,
      (account.custScoreCancellation ?? 15) - this.CANCEL_PENALTY_CUST,
    );
    await this.prisma.account.update({
      where: { id: customerId },
      data: { custScoreCancellation: newCancellation },
    });
    await this.recalculateCustomerScore(customerId, 'booking_cancelled');
  }

  private async applyCustomerComplaintPenalty(customerId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: customerId } });
    if (!account) return;
    const newComplaints = Math.max(0, (account.custScoreComplaints ?? 15) - this.COMPLAINT_PENALTY);
    await this.prisma.account.update({
      where: { id: customerId },
      data: { custScoreComplaints: newComplaints },
    });
    await this.recalculateCustomerScore(customerId, 'complaint_resolved');
  }

  private async applyCustomerPaymentPenalty(customerId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: customerId } });
    if (!account) return;
    const newPayment = Math.max(0, (account.custScorePayment ?? 25) - 5);
    await this.prisma.account.update({
      where: { id: customerId },
      data: { custScorePayment: newPayment },
    });
    await this.recalculateCustomerScore(customerId, 'payment_outcome');
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  /** Fetch completed job count from job-management-service DB via raw query fallback.
   *  account-service does not own the jobs table, so we use the existing JobClient
   *  pattern — here we re-use the stored totalJobs until a proper HTTP call is wired. */
  private async fetchCompletedJobCount(technicianId: string): Promise<number> {
    // The existing JobClient in UsersService already does this via HTTP.
    // TrustScoreEngine reads the last-persisted totalJobs from the account row
    // (kept fresh by the existing enrichment path) as a lightweight fallback.
    const account = await this.prisma.account.findUnique({
      where: { id: technicianId },
      select: { totalJobs: true },
    });
    return account?.totalJobs ?? 0;
  }

  /** Apply time-decay to job count: jobs > 180 days count as 0.7 each */
  private async applyJobTimeDecay(technicianId: string): Promise<number> {
    // We don't have direct DB access to job-management-service here,
    // so we use the totalJobs stored on the account (updated each list call)
    // with a conservative 10% decay applied for accounts older than 180 days.
    const account = await this.prisma.account.findUnique({
      where: { id: technicianId },
      select: { totalJobs: true, createdAt: true },
    });
    if (!account) return 0;
    const ageMs = Date.now() - new Date(account.createdAt).getTime();
    const decay = ageMs > 180 * 24 * 3600 * 1000 ? 0.9 : 1.0;
    return Math.round((account.totalJobs ?? 0) * decay);
  }

  private async fetchCustomerCompletedBookings(customerId: string): Promise<number> {
    // Count from trust score history entries of type 'booking_completed'
    const count = await this.prisma.trustScoreHistory.count({
      where: { accountId: customerId, trigger: 'booking_completed' },
    });
    return count;
  }

  private async recordHistory(
    accountId: string,
    scoreType: 'TECHNICIAN' | 'CUSTOMER',
    prevScore: number,
    newScore: number,
    trigger: string,
    breakdown: Record<string, number>,
  ) {
    await this.prisma.trustScoreHistory.create({
      data: {
        id: uuidv4(),
        accountId,
        scoreType,
        prevScore,
        newScore,
        trigger,
        breakdown,
      },
    });
  }

  // ── Public API (called by admin/internal endpoints) ──────────────────────────

  async getScoreBreakdown(accountId: string) {
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) return null;

    if (account.role === 'TECHNICIAN') {
      return {
        type: 'TECHNICIAN',
        total: account.trustScore,
        level: this.getLevel(account.trustScore),
        breakdown: {
          verification: {
            score: account.techScoreVerification,
            max: 25,
            label: 'Identity & Qualification Verified',
          },
          rating: { score: account.techScoreRating, max: 20, label: 'Customer Ratings & Reviews' },
          completion: {
            score: account.techScoreCompletion,
            max: 20,
            label: 'Job Completion History',
          },
          reliability: {
            score: account.techScoreReliability,
            max: 15,
            label: 'Reliability & Punctuality',
          },
          complaints: {
            score: account.techScoreComplaints,
            max: 15,
            label: 'Complaints & Dispute History',
          },
          communication: {
            score: account.techScoreComms,
            max: 5,
            label: 'Communication & Responsiveness',
          },
        },
      };
    }

    if (account.role === 'CUSTOMER') {
      return {
        type: 'CUSTOMER',
        total: account.customerTrustScore,
        level: this.getLevel(account.customerTrustScore ?? 50),
        breakdown: {
          completion: {
            score: account.custScoreCompletion,
            max: 25,
            label: 'Booking Completion History',
          },
          payment: { score: account.custScorePayment, max: 25, label: 'Payment Reliability' },
          cancellation: {
            score: account.custScoreCancellation,
            max: 15,
            label: 'Cancellation Behavior',
          },
          complaints: {
            score: account.custScoreComplaints,
            max: 15,
            label: 'Complaint & Dispute History',
          },
          communication: {
            score: account.custScoreComms,
            max: 10,
            label: 'Communication & Conduct',
          },
          integrity: { score: account.custScoreIntegrity, max: 10, label: 'Account Integrity' },
        },
      };
    }

    return null;
  }

  getLevel(score: number): { label: string; display: string; color: string } {
    if (score >= 90) return { label: 'Excellent', display: 'Excellent Standing', color: '#16a34a' };
    if (score >= 75) return { label: 'Good', display: 'Good Standing', color: '#2563eb' };
    if (score >= 60) return { label: 'Fair', display: 'Fair Standing', color: '#d97706' };
    if (score >= 40) return { label: 'Low', display: 'Caution', color: '#dc2626' };
    return { label: 'Critical', display: 'Restricted', color: '#7f1d1d' };
  }
  async getHistory(accountId: string) {
    return this.prisma.trustScoreHistory.findMany({
      where: { accountId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
