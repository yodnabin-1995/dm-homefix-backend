import { Module } from '@nestjs/common';
import {
  PrometheusModule,
  makeHistogramProvider,
  makeCounterProvider,
  makeGaugeProvider,
} from '@willsoto/nestjs-prometheus';

/**
 * MetricsModule
 * ─────────────
 * Import this into every service's AppModule to expose:
 *   GET /api/v1/metrics   ← Prometheus scrape endpoint
 *
 * Default metrics collected automatically:
 *   - nodejs_heap_size_used_bytes
 *   - nodejs_eventloop_lag_seconds
 *   - nodejs_active_handles_total
 *   - process_cpu_seconds_total
 *   - process_resident_memory_bytes
 *
 * Custom DM HomeFix business metrics:
 *   - http_requests_total (counter)
 *   - http_request_duration_seconds (histogram)
 *   - dmhomefix_bookings_created_total (counter)
 *   - dmhomefix_jobs_completed_total (counter)
 *   - dmhomefix_active_bookings (gauge)
 *   - dmhomefix_auth_logins_total (counter)
 *   - dmhomefix_auth_registrations_total (counter)
 *   - dmhomefix_auth_failures_total (counter)
 *   - dmhomefix_payments_total_amount (counter)
 *   - dmhomefix_users_registered_total (counter)
 */
@Module({
  imports: [
    PrometheusModule.register({
      path: '/api/v1/metrics',
      defaultMetrics: { enabled: true },
    }),
  ],
  providers: [
    // ── HTTP metrics ──────────────────────────────────────────────────────────
    makeCounterProvider({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'path', 'status', 'job'],
    }),
    makeHistogramProvider({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'path', 'status', 'job'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    }),

    // ── Business metrics ──────────────────────────────────────────────────────
    makeCounterProvider({
      name: 'dmhomefix_bookings_created_total',
      help: 'Total bookings created',
    }),
    makeCounterProvider({
      name: 'dmhomefix_jobs_completed_total',
      help: 'Total jobs completed',
    }),
    makeGaugeProvider({
      name: 'dmhomefix_active_bookings',
      help: 'Currently active bookings',
    }),
    makeCounterProvider({
      name: 'dmhomefix_auth_logins_total',
      help: 'Total successful logins',
    }),
    makeCounterProvider({
      name: 'dmhomefix_auth_registrations_total',
      help: 'Total user registrations',
    }),
    makeCounterProvider({
      name: 'dmhomefix_auth_failures_total',
      help: 'Total authentication failures',
      labelNames: ['reason'],
    }),
    makeCounterProvider({
      name: 'dmhomefix_payments_total_amount',
      help: 'Total payment amount processed in ETB',
    }),
    makeCounterProvider({
      name: 'dmhomefix_users_registered_total',
      help: 'Total registered users',
      labelNames: ['role'],
    }),
  ],
  exports: [PrometheusModule],
})
export class MetricsModule {}
