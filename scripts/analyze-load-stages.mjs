import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { composeArgs, root } from './lib/local-config.mjs'

const [run] = process.argv.slice(2)
assert(/^load-[0-9TZ-]+$/.test(run || ''), 'Usage: node scripts/analyze-load-stages.mjs LOAD_DIRECTORY')
const resultFile = path.posix.join('docs/evidence/complete', run, 'result.json')
const result = JSON.parse(readFileSync(path.join(root, resultFile), 'utf8'))
const query = `SELECT JSON_OBJECT('messageId',CAST(m.id AS CHAR),'createdAt',m.created_at,
  'saveToPublishAttemptMs',TIMESTAMPDIFF(MICROSECOND,m.created_at,p.started_at)/1000.0,
  'publicationAttemptMs',TIMESTAMPDIFF(MICROSECOND,p.started_at,p.finished_at)/1000.0,
  'saveToConsumeMs',TIMESTAMPDIFF(MICROSECOND,m.created_at,q.started_at)/1000.0,
  'consumeHandlingMs',TIMESTAMPDIFF(MICROSECOND,q.started_at,q.finished_at)/1000.0)
  FROM messages m JOIN conversations c ON c.id=m.conversation_id
  JOIN outbox_events e ON e.message_id=m.id
  LEFT JOIN mq_publication_attempts p ON p.id=(SELECT MIN(p2.id) FROM mq_publication_attempts p2 WHERE p2.event_id=e.id)
  LEFT JOIN mq_consumption_attempts q ON q.id=(SELECT MIN(q2.id) FROM mq_consumption_attempts q2 WHERE q2.event_id=e.id)
  WHERE c.group_name LIKE '${run} %'`
const output = execFileSync('docker', [...composeArgs(), 'exec', '-T', 'mysql', 'sh', '-c',
  'MYSQL_PWD="$MYSQL_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u chat_app -D chat_complete --batch --raw --skip-column-names -e "$1"',
  'sh', query], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 128 * 1024 * 1024 })
const rows = output.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse)
assert.equal(rows.length, result.syncSavedCount, 'Audit query count differs from saved-message evidence')
const stages = Object.fromEntries(['saveToPublishAttemptMs', 'publicationAttemptMs', 'saveToConsumeMs', 'consumeHandlingMs']
  .map(name => {
    const values = rows.map(row => row[name]).filter(value => value !== null).sort((a, b) => a - b)
    const percentile = p => values.length ? values[Math.ceil(values.length * p) - 1] : null
    return [name, { samples: values.length, missing: rows.length - values.length, p50: percentile(.5),
      p95: percentile(.95), p99: percentile(.99), max: values.at(-1) ?? null }]
  }))
const report = { loadResult: resultFile, measuredAt: new Date().toISOString(), savedMessages: rows.length, stages,
  slowestSaveToConsume: rows.filter(row => row.saveToConsumeMs !== null)
    .sort((a, b) => b.saveToConsumeMs - a.saveToConsumeMs).slice(0, 20),
  scope: 'Read-only post-run SQL audit analysis, same database clock. Insert timestamps are not exact transaction commits. First attempt includes retries/unknown confirmations as recorded; this does not measure socket delivery or prove the root cause of a transient spike.' }
const directory = path.join(root, 'docs/evidence/performance')
mkdirSync(directory, { recursive: true })
const file = path.join(directory, `${run}-stages.json`)
writeFileSync(file, JSON.stringify(report, null, 2))
console.log(JSON.stringify({ file: path.relative(root, file).replaceAll(path.sep, '/'), savedMessages: rows.length, stages }))
