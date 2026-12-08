import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { composeArgs, root } from './lib/local-config.mjs'

const execute = promisify(execFile)
const [label = `profile-${Date.now()}`, duration = '60'] = process.argv.slice(2)
assert(/^[a-zA-Z0-9-]{1,80}$/.test(label), 'Invalid evidence label')
assert(/^\d+$/.test(duration) && Number(duration) <= 3600 && Number(duration) > 0)
const directory = path.join(root, 'docs/evidence/performance')
await mkdir(directory, { recursive: true })
const sql = async query => {
  const result = await execute('docker', [...composeArgs(), 'exec', '-T', 'mysql', 'sh', '-c',
    'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql --default-character-set=utf8mb4 -h 127.0.0.1 -u root -D chat_complete --batch --raw --skip-column-names -e "$1"',
    'sh', query], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 })
  return result.stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}
const digest = () => sql(`SELECT JSON_OBJECT('digest',DIGEST,'statement',DIGEST_TEXT,'calls',COUNT_STAR,
  'timePs',SUM_TIMER_WAIT,'rowsExamined',SUM_ROWS_EXAMINED,'rowsAffected',SUM_ROWS_AFFECTED) FROM
  performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME='chat_complete' AND DIGEST IS NOT NULL`)
const storage = () => sql(`SELECT JSON_OBJECT('event',EVENT_NAME,'writes',COUNT_WRITE,
  'writeTimePs',SUM_TIMER_WRITE,'miscCalls',COUNT_MISC,'miscTimePs',SUM_TIMER_MISC,
  'writtenBytes',SUM_NUMBER_OF_BYTES_WRITE) FROM performance_schema.file_summary_by_event_name
  WHERE EVENT_NAME LIKE 'wait/io/file/innodb/%' OR EVENT_NAME LIKE 'wait/io/file/sql/binlog%'`)
const delta = (before, after) => {
  const initial = new Map(before.map(item => [item.digest, item]))
  return after.map(item => {
    const old = initial.get(item.digest) || {}
    const calls = item.calls - (old.calls || 0), milliseconds = (item.timePs - (old.timePs || 0)) / 1e9
    return { statement: item.statement, calls, totalMs: milliseconds,
      averageMs: calls ? milliseconds / calls : 0, rowsExamined: item.rowsExamined - (old.rowsExamined || 0) }
  }).filter(item => item.calls > 0).sort((a, b) => b.totalMs - a.totalMs)
}
const beforeIdle = await digest()
await new Promise(resolve => setTimeout(resolve, 5000))
const afterIdle = await digest()
const initialDirectories = new Set(await readdir(path.join(root, 'docs/evidence/complete')))
const resources = []
let sampling = false
async function sampleResources() {
  if (sampling) return
  sampling = true
  try {
    const { stdout } = await execute('docker', ['stats', '--no-stream', '--format', '{{json .}}',
      'chujian-chat-complete-gateway-a-1', 'chujian-chat-complete-gateway-b-1',
      'chujian-chat-complete-mysql-1', 'chujian-chat-complete-broker-1'],
    { windowsHide: true, timeout: 15000 })
    resources.push({ at: new Date().toISOString(), containers: stdout.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) })
  } catch (error) { resources.push({ at: new Date().toISOString(), error: error.message }) }
  finally { sampling = false }
}
const baseline = await digest()
const beforeStorage = await storage()
const [durability] = await sql(`SELECT JSON_OBJECT('innodbFlushLogAtTrxCommit',
  @@GLOBAL.innodb_flush_log_at_trx_commit,'syncBinlog',@@GLOBAL.sync_binlog)`)
const interval = setInterval(() => { void sampleResources() }, 5000)
const child = spawn(process.execPath, ['frontend/tests/cluster-load.mjs'], {
  cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, CHAT_LOAD_CONNECTIONS: '500', CHAT_LOAD_SENDERS: '50', CHAT_LOAD_RECEIVERS: '5',
    CHAT_LOAD_RECEIVER_USERS: '3', CHAT_LOAD_RATE: '100', CHAT_LOAD_SECONDS: duration },
})
let output = ''
child.stdout.on('data', chunk => { output += chunk; process.stdout.write(chunk) })
child.stderr.on('data', chunk => { output += chunk; process.stderr.write(chunk) })
const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
clearInterval(interval)
await sampleResources()
const after = await digest()
const afterStorage = await storage()
const storageByEvent = new Map(beforeStorage.map(item => [item.event, item]))
const storageDelta = afterStorage.map(item => {
  const before = storageByEvent.get(item.event) || {}
  return { event: item.event, writes: item.writes - (before.writes || 0),
    writeMs: (item.writeTimePs - (before.writeTimePs || 0)) / 1e9,
    miscCalls: item.miscCalls - (before.miscCalls || 0),
    miscMs: (item.miscTimePs - (before.miscTimePs || 0)) / 1e9,
    writtenBytes: item.writtenBytes - (before.writtenBytes || 0) }
})
const added = (await readdir(path.join(root, 'docs/evidence/complete')))
  .filter(name => name.startsWith('load-') && !initialDirectories.has(name))
assert.equal(added.length, 1, 'Expected one new load result')
const run = added[0]
const result = JSON.parse(await readFile(path.join(root, 'docs/evidence/complete', run, 'result.json'), 'utf8'))
const stages = await sql(`SELECT JSON_OBJECT('messageId',m.id,
  'saveToPublishAttemptMs',TIMESTAMPDIFF(MICROSECOND,m.created_at,p.started_at)/1000.0,
  'publicationAttemptMs',TIMESTAMPDIFF(MICROSECOND,p.started_at,p.finished_at)/1000.0,
  'saveToConsumeMs',TIMESTAMPDIFF(MICROSECOND,m.created_at,q.started_at)/1000.0,
  'consumeHandlingMs',TIMESTAMPDIFF(MICROSECOND,q.started_at,q.finished_at)/1000.0)
  FROM messages m JOIN conversations c ON c.id=m.conversation_id
  JOIN outbox_events e ON e.message_id=m.id
  LEFT JOIN mq_publication_attempts p ON p.id=(SELECT MIN(p2.id) FROM mq_publication_attempts p2 WHERE p2.event_id=e.id)
  LEFT JOIN mq_consumption_attempts q ON q.id=(SELECT MIN(q2.id) FROM mq_consumption_attempts q2 WHERE q2.event_id=e.id)
  WHERE c.group_name LIKE '${run} %'`)
const quantile = (values, p) => values.length ? values.sort((a, b) => a - b)[Math.ceil(values.length * p) - 1] : null
const stageSummary = Object.fromEntries(['saveToPublishAttemptMs', 'publicationAttemptMs', 'saveToConsumeMs', 'consumeHandlingMs']
  .map(name => {
    const values = stages.map(item => item[name]).filter(value => value !== null)
    return [name, { samples: values.length, p50: quantile([...values], .5),
      p95: quantile([...values], .95), p99: quantile([...values], .99) }]
  }))
const report = { label, recordedAt: new Date().toISOString(), status: result.status,
  loadResult: `docs/evidence/complete/${run}/result.json`,
  realtime: { p50: result.realtimeP50Ms, p95: result.realtimeP95Ms, p99: result.realtimeP99Ms },
  stageSummary, idleFiveSecondSql: delta(beforeIdle, afterIdle),
  loadAndSetupSql: delta(baseline, after), resources, durability, storageDelta,
  scope: 'Same-host 500 connections, 50 senders, five receivers, 100 aggregate messages/s. SQL timestamps use one database clock; insert-to-audit intervals include transaction work and are not exact commit or device timestamps. SQL digests cover connection setup and sync too. Other Docker workloads are retained.' }
await writeFile(path.join(directory, `${label}.json`), JSON.stringify(report, null, 2))
await writeFile(path.join(root, '.tools', `${label}.log`), output)
console.log(JSON.stringify({ profile: `docs/evidence/performance/${label}.json`, realtime: report.realtime, stageSummary }))
process.exitCode = code || 0
