/**
 * Business Metrics — singleton instances
 * ────────────────────────────────────────
 * Uses @prometheus-io/client (same package as @willsoto/nestjs-prometheus)
 * so all metrics share the SAME registry that serves /metrics.
 *
 * Call initBusinessMetrics() in main.ts BEFORE app.listen() to register
 * all counters/gauges into the shared registry.
 *
 * Usage in any service:
 *   import { bookingsCreatedCounter } from '@app/observability';
 *   bookingsCreatedCounter.inc();
 */
import { Counter, Gauge, register } from '@prometheus-io/client';

function getOrCreate<T>(name: string, factory: () => T): T {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as unknown as T;
  return factory();
}

export const bookingsCreatedCounter = getOrCreate(
  'dmhomefix_bookings_created_total',
  () =>
    new Counter({
      name: 'dmhomefix_bookings_created_total',
      help: 'Total bookings created',
    }),
);

export const activeBookingsGauge = getOrCreate(
  'dmhomefix_active_bookings',
  () =>
    new Gauge({
      name: 'dmhomefix_active_bookings',
      help: 'Currently active bookings',
    }),
);

export const jobsCompletedCounter = getOrCreate(
  'dmhomefix_jobs_completed_total',
  () =>
    new Counter({
      name: 'dmhomefix_jobs_completed_total',
      help: 'Total jobs completed',
    }),
);

export const authLoginsCounter = getOrCreate(
  'dmhomefix_auth_logins_total',
  () =>
    new Counter({
      name: 'dmhomefix_auth_logins_total',
      help: 'Total successful logins',
    }),
);

export const authFailuresCounter = getOrCreate(
  'dmhomefix_auth_failures_total',
  () =>
    new Counter({
      name: 'dmhomefix_auth_failures_total',
      help: 'Total authentication failures',
      labelNames: ['reason'] as const,
    }),
);

export const authRegistrationsCounter = getOrCreate(
  'dmhomefix_auth_registrations_total',
  () =>
    new Counter({
      name: 'dmhomefix_auth_registrations_total',
      help: 'Total user registrations',
      labelNames: ['role'] as const,
    }),
);

export const paymentsAmountCounter = getOrCreate(
  'dmhomefix_payments_total_amount',
  () =>
    new Counter({
      name: 'dmhomefix_payments_total_amount',
      help: 'Total payment amount processed in ETB',
    }),
);

export const quotesSubmittedCounter = getOrCreate(
  'dmhomefix_quotes_submitted_total',
  () =>
    new Counter({
      name: 'dmhomefix_quotes_submitted_total',
      help: 'Total quotes submitted by technicians',
    }),
);

export const reviewsSubmittedCounter = getOrCreate(
  'dmhomefix_reviews_submitted_total',
  () =>
    new Counter({
      name: 'dmhomefix_reviews_submitted_total',
      help: 'Total reviews submitted',
    }),
);

/**
 * Call once in main.ts before app.listen() to ensure all metrics
 * are registered into the shared @prometheus-io/client registry.
 */
export function initBusinessMetrics(): void {
  void bookingsCreatedCounter;
  void activeBookingsGauge;
  void jobsCompletedCounter;
  void authLoginsCounter;
  void authFailuresCounter;
  void authRegistrationsCounter;
  void paymentsAmountCounter;
  void quotesSubmittedCounter;
  void reviewsSubmittedCounter;
}
