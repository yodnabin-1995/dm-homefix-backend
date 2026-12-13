#!/bin/bash
# ─── DM HomeFix — Monitoring Stack Backup ────────────────────────────────────
# Backs up Prometheus, Grafana and Loki data to ./backups/<date>/
#
# Schedule with cron (daily at 2am):
#   0 2 * * * /path/to/infrastructure/monitoring/backup/backup.sh >> /var/log/dmhomefix-backup.log 2>&1

set -euo pipefail

BACKUP_ROOT="$(dirname "$0")/backups"
DATE=$(date +%Y-%m-%d_%H%M%S)
BACKUP_DIR="${BACKUP_ROOT}/${DATE}"
RETENTION_DAYS=7

echo "========================================"
echo "DM HomeFix Monitoring Backup — ${DATE}"
echo "========================================"

mkdir -p "${BACKUP_DIR}"

# ── 1. Prometheus snapshot ────────────────────────────────────────────────────
echo "[1/3] Taking Prometheus snapshot..."
SNAPSHOT_RESPONSE=$(curl -s -X POST http://localhost:9090/api/v1/admin/tsdb/snapshot)
SNAPSHOT_NAME=$(echo "${SNAPSHOT_RESPONSE}" | grep -o '"name":"[^"]*"' | cut -d'"' -f4)

if [ -n "${SNAPSHOT_NAME}" ]; then
  docker cp "dmhomefix-prometheus:/prometheus/snapshots/${SNAPSHOT_NAME}" \
    "${BACKUP_DIR}/prometheus-snapshot"
  echo "    ✓ Prometheus snapshot: ${SNAPSHOT_NAME}"
else
  echo "    ✗ Prometheus snapshot failed: ${SNAPSHOT_RESPONSE}"
fi

# ── 2. Grafana database backup ────────────────────────────────────────────────
echo "[2/3] Backing up Grafana database..."
docker cp "dmhomefix-grafana:/var/lib/grafana/grafana.db" \
  "${BACKUP_DIR}/grafana.db" && \
  echo "    ✓ Grafana database backed up" || \
  echo "    ✗ Grafana backup failed"

# ── 3. Loki data backup ───────────────────────────────────────────────────────
echo "[3/3] Backing up Loki chunks..."
docker run --rm \
  -v dmhomefix-loki-data:/loki:ro \
  -v "${BACKUP_DIR}:/backup" \
  alpine tar czf /backup/loki-data.tar.gz -C /loki . && \
  echo "    ✓ Loki data backed up" || \
  echo "    ✗ Loki backup failed"

# ── Compress entire backup ────────────────────────────────────────────────────
echo "Compressing backup..."
tar czf "${BACKUP_ROOT}/${DATE}.tar.gz" -C "${BACKUP_ROOT}" "${DATE}"
rm -rf "${BACKUP_DIR}"
echo "✓ Backup saved: ${BACKUP_ROOT}/${DATE}.tar.gz"
du -sh "${BACKUP_ROOT}/${DATE}.tar.gz"

# ── Prune old backups ─────────────────────────────────────────────────────────
echo "Cleaning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_ROOT}" -name "*.tar.gz" -mtime "+${RETENTION_DAYS}" -delete
echo "✓ Old backups pruned"

echo ""
echo "Current backups:"
ls -lh "${BACKUP_ROOT}"/*.tar.gz 2>/dev/null || echo "  (none)"
echo "========================================"
echo "Backup complete at $(date)"
echo "========================================"
