import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, copyFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { root } from './lib/local-config.mjs'

const stamp = Date.now()
const target = path.resolve(process.argv[2] || path.join(root, `.tools/clean-source-${stamp}`))
assert(!existsSync(target), 'Use a new, empty destination; this check never overwrites a directory')
assert(target !== root && !root.startsWith(target + path.sep), 'Destination must not contain the source directory')
const ignored = new Set(['.tools', '.git', '.idea', 'node_modules', 'target', 'dist', 'test-results', '.qa'])
let copied = 0
function snapshot(source, destination) {
  mkdirSync(destination, { recursive: true })
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (ignored.has(entry.name) || entry.name.startsWith('.env') || /\.(log|env|zip|pem|key)$/.test(entry.name)) continue
    if (entry.isDirectory()) snapshot(path.join(source, entry.name), path.join(destination, entry.name))
    else if (entry.isFile()) { copyFileSync(path.join(source, entry.name), path.join(destination, entry.name)); copied++ }
  }
}
snapshot(root, target)
const project = `chat-clean-${stamp}`
const envFile = path.join(target, '.tools/cluster.env')
const environment = { ...process.env, CHAT_CLUSTER_ENV_FILE: envFile }
const run = (file, args, options = {}) => execFileSync(file, args, {
  cwd: target, env: environment, stdio: 'inherit', windowsHide: true, ...options,
})
const result = { status: 'FAIL', sourceDirectory: 'fresh source snapshot',
  project, copiedFiles: copied, retainedExistingDemoData: true,
  scope: 'Fresh source directory and new Compose volumes on the same Windows Docker Desktop host; Linux container compilation; Docker image/build caches may be reused. Not native Linux/macOS host validation.',
  checks: [] }
try {
  const before = execFileSync('docker', ['volume', 'ls', '--filter',
    `label=com.docker.compose.project=${project}`, '--format', '{{.Name}}'], { encoding: 'utf8', windowsHide: true })
  assert.equal(before.trim(), '')
  result.checks.push('No existing project data volumes')
  for (const relative of ['frontend/node_modules', 'frontend/dist', 'backend/target', '.tools/stack-artifacts/backend.jar'])
    assert(!existsSync(path.join(target, relative)), `Unexpected cached artifact ${relative}`)
  result.checks.push('No copied dependencies, application binaries or local credentials')
  run(process.execPath, ['scripts/start-local.mjs', 'start', '--config', envFile,
    '--project', project, '--port-base', '15190'])
  result.checks.push('Source container build and all services healthy on separate ports')
  if (process.platform === 'win32') {
    run('cmd.exe', ['/d', '/c', 'npm.cmd ci --no-audit --no-fund'], { cwd: path.join(target, 'frontend') })
  } else {
    run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: path.join(target, 'frontend') })
  }
  run(process.execPath, ['frontend/tests/cluster.mjs'])
  result.checks.push('All seven actual dual-gateway scenarios, including per-connection reply routing, passed on new database')
  const response = await fetch('http://127.0.0.1:15190/', { signal: AbortSignal.timeout(15000) })
  assert(response.ok && (await response.text()).includes('<div id="app">'))
  result.checks.push('Built frontend served through isolated Nginx entry')
  result.status = 'PASS'
} catch (error) {
  result.error = error.message
  process.exitCode = 1
} finally {
  if (existsSync(envFile)) {
    try { run(process.execPath, ['scripts/start-local.mjs', 'stop', '--config', envFile]) }
    catch { result.cleanupError = 'Could not stop isolated services; inspect the project named in this report'; process.exitCode = 1; result.status = 'FAIL' }
  }
  const directory = path.join(root, 'docs/evidence/interview')
  mkdirSync(directory, { recursive: true })
  result.finishedAt = new Date().toISOString()
  writeFileSync(path.join(directory, 'clean-start.json'), JSON.stringify(result, null, 2))
  writeFileSync(path.join(directory, `clean-start-${stamp}.json`), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
}
