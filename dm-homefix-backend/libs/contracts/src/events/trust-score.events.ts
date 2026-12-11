export const TRUST_SCORE_EVENTS = {
  TECHNICIAN_RECALCULATE: 'trust_score.technician.recalculate',
  CUSTOMER_RECALCULATE:   'trust_score.customer.recalculate',
} as const;

export interface TechnicianTrustScoreRecalculateEvent {
  eventId:      string;
  eventType:    typeof TRUST_SCORE_EVENTS.TECHNICIAN_RECALCULATE;
  eventVersion: '1.0';
  occurredAt:   string;
  technicianId: string;
  trigger:      'review_submitted' | 'job_completed' | 'job_cancelled' | 'complaint_resolved' | 'verification_approved';
}

export interface CustomerTrustScoreRecalculateEvent {
  eventId:      string;
  eventType:    typeof TRUST_SCORE_EVENTS.CUSTOMER_RECALCULATE;
  eventVersion: '1.0';
  occurredAt:   string;
  customerId:   string;
  trigger:      'booking_completed' | 'booking_cancelled' | 'payment_outcome' | 'complaint_resolved';
}
