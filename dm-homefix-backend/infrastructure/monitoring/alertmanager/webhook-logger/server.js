/**
 * Alert Webhook Logger
 * Receives alerts from Alertmanager and writes them to a log file.
 * Access logs: docker logs dmhomefix-alert-webhook
 * Or check: infrastructure/monitoring/alertmanager/alerts.log
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const LOG_FILE = '/alerts/alerts.log';
const PORT = 5001;

function formatAlert(body) {
  const lines = [];
  const ts = new Date().toISOString();
  for (const alert of body.alerts || []) {
    const status = alert.status.toUpperCase();
    const name = alert.labels?.alertname ?? 'unknown';
    const job = alert.labels?.job ?? '-';
    const severity = alert.labels?.severity ?? '-';
    const summary = alert.annotations?.summary ?? '-';
    const description = alert.annotations?.description ?? '-';
    lines.push(`[${ts}] ${status} | ${severity.toUpperCase()} | ${name} | job=${job}`);
    lines.push(`  Summary: ${summary}`);
    lines.push(`  Detail:  ${description}`);
    lines.push('');
  }
  return lines.join('\n');
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/alert') {
    res.writeHead(404); res.end(); return;
  }
  let raw = '';
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    try {
      const body = JSON.parse(raw);
      const text = formatAlert(body);
      console.log(text);
      fs.appendFileSync(LOG_FILE, text + '\n');
      res.writeHead(200); res.end('ok');
    } catch (e) {
      console.error('Parse error:', e.message);
      res.writeHead(400); res.end();
    }
  });
});

server.listen(PORT, () => {
  console.log(`Alert webhook logger listening on :${PORT}`);
  console.log(`Logs written to ${LOG_FILE}`);
});
