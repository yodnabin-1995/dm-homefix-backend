export const BOOKING_EVENTS = {
  CREATED:        'booking.created',
  CANCELLED:      'booking.cancelled',
  ASSIGNED:       'booking.assigned',
  STATUS_CHANGED: 'booking.status_changed',
} as const;

export interface BookingCreatedEvent {
  eventId: string;
  eventType: typeof BOOKING_EVENTS.CREATED;
  eventVersion: '1.0';
  occurredAt: string;
  bookingId: string;
  customerId: string;
  serviceCategoryId: string;
  location: string;
}

export interface BookingCancelledEvent {
  eventId: string;
  eventType: typeof BOOKING_EVENTS.CANCELLED;
  eventVersion: '1.0';
  occurredAt: string;
  bookingId: string;
  customerId: string;
  technicianId: string | null;
  serviceCategoryId: string;
}

export interface BookingAssignedEvent {
  eventId: string;
  eventType: typeof BOOKING_EVENTS.ASSIGNED;
  eventVersion: '1.0';
  occurredAt: string;
  bookingId: string;
  customerId: string;
  technicianId: string;
  serviceCategoryId: string;
  location: string;
}

export interface BookingStatusChangedEvent {
  eventId: string;
  eventType: typeof BOOKING_EVENTS.STATUS_CHANGED;
  eventVersion: '1.0';
  occurredAt: string;
  bookingId: string;
  customerId: string;
  technicianId: string | null;
  serviceCategoryId: string;
  newStatus: string;
  previousStatus: string;
}
