# DM HomeFix — Monitoring Stack

Full observability stack: **Prometheus** (metrics) + **Grafana** (dashboards) + **Loki** (logs) + **Alloy** (log collector).

## Architecture

```
NestJS Services (/api/v1/metrics)
        │
        ▼
   Prometheus (:9090)  ◄── scrapes every 15s
        │
        ▼
    Grafana (:3100) ◄── dashboards, alerts
        │
   Loki (:3200) ◄── log storage (31 days)
        ▲
   Alloy ◄── collects Docker container logs
```

## Start the monitoring stack

```bash
# From the backend root
docker compose -f infrastructure/monitoring/docker-compose.yml up -d
```

## Access

| Service    | URL                        | Credentials          |
|------------|----------------------------|----------------------|
| Grafana    | http://localhost:3100       | admin / dmhomefix_monitoring |
| Prometheus | http://localhost:9090       | (no auth)            |
| Loki       | http://localhost:3200       | (internal only)      |

## Pre-built dashboards (auto-loaded)

| Dashboard                   | What it shows |
|-----------------------------|---------------|
| Services Overview           | HTTP req/s, error rate, p95 latency per service |
| Node.js Runtime             | Heap, GC, event loop lag, CPU per service |
| Business Metrics            | Bookings, jobs, payments, auth events |

## Persistent volumes

| Volume                     | Contains              | Retention |
|----------------------------|-----------------------|-----------|
| `dmhomefix-prometheus-data`| Time-series metrics   | 30 days   |
| `dmhomefix-grafana-data`   | Dashboards, users, DB | Forever   |
| `dmhomefix-loki-data`      | Container logs        | 31 days   |

## Backup

Run manually or schedule with cron:

```bash
chmod +x infrastructure/monitoring/backup/backup.sh
./infrastructure/monitoring/backup/backup.sh
```

Schedule daily at 2am (Linux/Mac):
```bash
0 2 * * * /path/to/infrastructure/monitoring/backup/backup.sh >> /var/log/dmhomefix-backup.log 2>&1
```

Backups are saved to `infrastructure/monitoring/backup/backups/` and kept for 7 days.

## Add metrics to a new service

1. Import `MetricsModule` in the service's `AppModule`:
```typescript
import { MetricsModule } from '@app/observability';

@Module({
  imports: [MetricsModule, ...],
})
export class AppModule {}
```

2. Inject and use counters/histograms anywhere:
```typescript
import { InjectMetric } from '@willsoto/nestjs-prometheus';
import { Counter } from 'prom-client';

constructor(
  @InjectMetric('dmhomefix_bookings_created_total')
  private bookingCounter: Counter<string>,
) {}

// In your service method:
this.bookingCounter.inc();
```

3. Add scrape config to `prometheus/prometheus.yml`.

## Metrics exposed by each service

```
GET /api/v1/metrics
```

Default Node.js metrics + DM HomeFix custom metrics:
- `http_requests_total` — by method, path, status
- `http_request_duration_seconds` — histogram with p50/p95/p99
- `dmhomefix_bookings_created_total`
- `dmhomefix_jobs_completed_total`
- `dmhomefix_active_bookings` (gauge)
- `dmhomefix_auth_logins_total`
- `dmhomefix_auth_registrations_total`
- `dmhomefix_auth_failures_total`
- `dmhomefix_payments_total_amount`
- `dmhomefix_users_registered_total`
