import { Module } from '@nestjs/common';
import { PrometheusModule } from '@willsoto/nestjs-prometheus';
import { HttpMetricsInterceptor } from './http-metrics.interceptor';

// Importing this file causes all business metric singletons to register
// into prom-client's default registry before the first /metrics scrape.
import './business-metrics';

@Module({
  imports: [
    PrometheusModule.register({
      path: '/metrics',
      defaultMetrics: { enabled: true },
    }),
  ],
  providers: [HttpMetricsInterceptor],
  exports: [PrometheusModule, HttpMetricsInterceptor],
})
export class MetricsModule {}
