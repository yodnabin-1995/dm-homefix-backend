import { Module } from '@nestjs/common';
import {
  PrometheusModule,
  makeHistogramProvider,
  makeCounterProvider,
  makeGaugeProvider,
} from '@willsoto/nestjs-prometheus';
import { HttpMetricsInterceptor } from './http-metrics.interceptor';

/**
 * MetricsModule
 * ─────────────
 * Import into every service AppModule to get:
 *   GET /api/v1/metrics  ← Prometheus scrape endpoint
 *
 * Also register HttpMetricsInterceptor in main.ts:
 *   app.useGlobalInterceptors(app.get(HttpMetricsInterceptor));
 */
@Module({
  imports: [
    PrometheusModule.register({
      path: '/metrics',
      defaultMetrics: { enabled: true },
    }),
  ],
  providers: [
    HttpMetricsInterceptor,

    // ── HTTP metrics ──────────────────────────────────────────────────────────
    makeCounterProvider({
      name: 'http_requests_total',
      help: 'Total HTTP requests',
      labelNames: ['method', 'path', 'status_code'],
    }),
    makeHistogramProvider({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'path', 'status_code'],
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
      labelNames: ['role'],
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
    makeCounterProvider({
      name: 'dmhomefix_quotes_submitted_total',
      help: 'Total quotes submitted by technicians',
    }),
    makeCounterProvider({
      name: 'dmhomefix_reviews_submitted_total',
      help: 'Total reviews submitted',
    }),
    makeGaugeProvider({
      name: 'dmhomefix_trust_score',
      help: 'Current trust score per account',
      labelNames: ['account_id', 'role'],
    }),
  ],
  exports: [PrometheusModule, HttpMetricsInterceptor],
})
export class MetricsModule {}
