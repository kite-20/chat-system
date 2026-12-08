// Read-only SQL checks; retain a fingerprint of every pre-existing account and message.
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile, access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const evidence = process.env.CHAT_EVIDENCE_DIR
  ? path.resolve(process.env.CHAT_EVIDENCE_DIR)
  : path.join(root, 'docs/evidence/round2-netty-2026-11-16')
const baselinePath = path.join(evidence, 'data-before.json')
const mode = process.argv[2]
if (!['capture', 'verify'].includes(mode)) throw new Error('Use capture or verify')

function query(sql) {
  return execFileSync('docker', [
    'compose', '--env-file', path.join(root, '.tools/database.env'), '-f', path.join(root, 'deploy/compose.yaml'),
    'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_dev --batch --skip-column-names --raw -e "$1"',
    'sh', sql,
  ], { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim()
}
function fingerprints(table, columns) {
  const text = query(`SELECT id,SHA2(CAST(JSON_ARRAY(${columns}) AS CHAR),256) FROM ${table} ORDER BY id`)
  return Object.fromEntries(text ? text.split('\n').map(row => row.trim().split('\t')) : [])
}
const current = {
  checkedAt: new Date().toISOString(),
  users: fingerprints('users', 'id,username,password_hash,nickname,created_at'),
  messages: fingerprints('messages', 'id,conversation_id,seq,sender_id,client_message_id,payload_hash,content,created_at'),
  migrations: query('SELECT version,checksum,success FROM flyway_schema_history WHERE version IS NOT NULL ORDER BY installed_rank'),
}
await mkdir(evidence, { recursive: true })
if (mode === 'capture') {
  const exists = await access(baselinePath).then(() => true, () => false)
  assert.equal(exists, false, 'An existing baseline must never be overwritten')
  await writeFile(baselinePath, JSON.stringify(current, null, 2), { flag: 'wx' })
  console.log(JSON.stringify({ captured: true, users: Object.keys(current.users).length, messages: Object.keys(current.messages).length }))
} else {
  const before = JSON.parse(await readFile(baselinePath, 'utf8'))
  for (const table of ['users', 'messages']) {
    for (const [id, hash] of Object.entries(before[table])) {
      assert.equal(current[table][id], hash, `Existing ${table} row ${id} changed or disappeared`)
    }
  }
  assert.equal(current.migrations, before.migrations, 'Unexpected schema migration')
  const result = {
    passed: true, checkedAt: current.checkedAt,
    preservedUsers: Object.keys(before.users).length, preservedMessages: Object.keys(before.messages).length,
    totalUsers: Object.keys(current.users).length, totalMessages: Object.keys(current.messages).length,
    appendedMessages: Object.keys(current.messages).length - Object.keys(before.messages).length,
    schemaUnchanged: true,
  }
  await writeFile(path.join(evidence, 'data-result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
}
