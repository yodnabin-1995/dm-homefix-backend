export const COMPLAINT_EVENTS = {
  RESOLVED: 'complaint.resolved',
} as const;

/**
 * Published by review-complaint-service when an admin resolves a complaint.
 * outcome:
 *   UPHELD   = complaint was valid → penalise the technician / customer
 *   DISMISSED = complaint was invalid / unsubstantiated → no score impact
 */
export interface ComplaintResolvedEvent {
  eventId:      string;
  eventType:    typeof COMPLAINT_EVENTS.RESOLVED;
  eventVersion: '1.0';
  occurredAt:   string;
  complaintId:  string;
  bookingId:    string;
  customerId:   string;
  technicianId: string | null;
  outcome:      'UPHELD' | 'DISMISSED';
}
