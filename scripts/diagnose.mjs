import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { composeArgs, readSettings } from './lib/local-config.mjs'

const [operation = 'metrics', value] = process.argv.slice(2)
const settings = readSettings()
if (operation === 'trace') {
  if (!/^[1-9]\d{0,17}$/.test(value || '')) throw new Error('Usage: node scripts/diagnose.mjs trace MESSAGE_ID')
  const sql = `
    SELECT id,conversation_id,seq,client_message_id,created_at FROM messages WHERE id=${value};
    SELECT id,message_id,status,attempts,replay_count,available_at,lease_until,last_error,published_at,last_mq_message_id
      FROM outbox_events WHERE message_id=${value};
    SELECT p.event_id,p.status,p.mq_message_id,p.error_code,p.started_at,p.finished_at
      FROM mq_publication_attempts p JOIN outbox_events e ON e.id=p.event_id
      WHERE e.message_id=${value} ORDER BY p.id DESC LIMIT 20;
    SELECT c.event_id,c.status,c.reconsume_times,c.dispatched_users,c.error_code,c.started_at,c.finished_at
      FROM mq_consumption_attempts c JOIN outbox_events e ON e.id=c.event_id
      WHERE e.message_id=${value} ORDER BY c.id DESC LIMIT 20;`
  const output = execFileSync('docker', [...composeArgs(), 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_complete --batch --raw -e "$1"',
    'sh', sql], { encoding: 'utf8', windowsHide: true, timeout: 20000 })
  process.stdout.write(output)
} else if (operation === 'metrics') {
  const base = `http://127.0.0.1:${settings.CHAT_A_HTTP_PORT || 8180}/api`
  const response = await fetch(`${base}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
    body: JSON.stringify({ username: 'alice', password: settings.CHAT_DEMO_PASSWORD || 'ChatDemo!2026',
      clientDeviceKey: randomUUID(), deviceName: 'Local operations CLI' }), signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error(`Operations login failed: ${response.status}`)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  try {
    const snapshots = []
    for (const port of [settings.CHAT_A_HTTP_PORT || 8180, settings.CHAT_B_HTTP_PORT || 8280]) {
      const result = await fetch(`http://127.0.0.1:${port}/api/metrics`, {
        headers: { Cookie: cookie, 'X-Chat-Ops-Token': settings.CHAT_CLUSTER_OPS_TOKEN || '' },
        signal: AbortSignal.timeout(15000),
      })
      if (!result.ok) throw new Error(`Metrics access failed: ${result.status}; initialize local configuration and restart gateways`)
      snapshots.push(await result.json())
    }
    console.log(JSON.stringify({ checkedAt: new Date().toISOString(), snapshots }, null, 2))
  } finally {
    await fetch(`${base}/auth/logout`, { method: 'POST',
      headers: { Cookie: cookie, 'X-Requested-With': 'fetch' }, signal: AbortSignal.timeout(15000) })
  }
} else {
  throw new Error('Usage: node scripts/diagnose.mjs metrics | trace MESSAGE_ID')
}
