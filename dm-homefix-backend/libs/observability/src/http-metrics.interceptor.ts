import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { Counter, Histogram, register } from '@prometheus-io/client';

function getOrCreateCounter(name: string, help: string, labelNames: string[]) {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Counter<string>;
  return new Counter({ name, help, labelNames: labelNames as readonly string[] });
}

function getOrCreateHistogram(name: string, help: string, labelNames: string[], buckets: number[]) {
  const existing = register.getSingleMetric(name);
  if (existing) return existing as Histogram<string>;
  return new Histogram({
    name,
    help,
    labelNames: labelNames as readonly string[],
    buckets,
  });
}

const httpRequestsTotal = getOrCreateCounter('http_requests_total', 'Total HTTP requests', [
  'method',
  'path',
  'status_code',
]);

const httpRequestDuration = getOrCreateHistogram(
  'http_request_duration_seconds',
  'HTTP request duration in seconds',
  ['method', 'path', 'status_code'],
  [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
);

@Injectable()
export class HttpMetricsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const { method } = req;

    const rawPath: string = req.path ?? req.url ?? '';
    const normalizedPath = rawPath
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':id')
      .replace(/\/\d+/g, '/:id');

    const end = httpRequestDuration.startTimer();

    return next.handle().pipe(
      tap({
        next: () => {
          const res = context.switchToHttp().getResponse();
          const statusCode = String(res.statusCode ?? 200);
          const labels = { method, path: normalizedPath, status_code: statusCode };
          httpRequestsTotal.inc(labels);
          end(labels);
        },
        error: (err: { status?: number }) => {
          const statusCode = String(err?.status ?? 500);
          const labels = { method, path: normalizedPath, status_code: statusCode };
          httpRequestsTotal.inc(labels);
          end(labels);
        },
      }),
    );
  }
}
