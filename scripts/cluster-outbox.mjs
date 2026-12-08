import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { composeArgs } from './lib/local-config.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const [operation = 'list', id] = process.argv.slice(2)
if (!['list', 'replay'].includes(operation) || (operation === 'replay' && !/^[1-9]\d{0,17}$/.test(id || ''))) {
  console.error('Usage: node scripts/cluster-outbox.mjs list | replay EVENT_ID')
  process.exit(2)
}
const sql = operation === 'list'
  ? `SELECT id,message_id,status,attempts,replay_count,available_at,last_error FROM outbox_events WHERE status<>'PUBLISHED' ORDER BY id LIMIT 100`
  : `UPDATE outbox_events SET status='PENDING',attempts=0,replay_count=replay_count+1,available_at=CURRENT_TIMESTAMP(6),lease_until=NULL,lease_token=NULL WHERE id=${id} AND status='FAILED'; SELECT ROW_COUNT() AS replayed;`
const output = execFileSync('docker', [...composeArgs(), 'exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_complete --batch --raw -e "$1"',
  'sh', sql], { encoding: 'utf8', windowsHide: true, timeout: 20000 })
process.stdout.write(output)
