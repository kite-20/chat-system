import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { root, composeArgs, initializeSettings, readSettings, envFile as defaultFile } from './lib/local-config.mjs'

const args = process.argv.slice(2)
const action = args[0] && !args[0].startsWith('--') ? args.shift() : 'start'
if (!['start', 'stop', 'status'].includes(action)) throw new Error('Usage: node scripts/start-local.mjs [start|stop|status]')
const options = {}
while (args.length) {
  const key = args.shift()
  if (!['--config', '--project', '--port-base'].includes(key) || !args.length) throw new Error('Invalid startup option')
  options[key] = args.shift()
}
const file = path.resolve(options['--config'] || defaultFile)
const run = (...command) => execFileSync('docker', command, { cwd: root, stdio: 'inherit', windowsHide: true })
run('info', '--format', '{{.ServerVersion}}')
if (action === 'start') {
  initializeSettings(file, { project: options['--project'],
    portBase: options['--port-base'] === undefined ? undefined : Number(options['--port-base']) })
}
const compose = composeArgs(file)
if (action === 'start') {
  run(...compose, '-f', path.join(root, 'deploy/source-build.yaml'), 'build', 'gateway-a', 'frontend')
  run(...compose, 'up', '-d', '--no-build', '--wait', '--wait-timeout', '300')
  run(...compose, 'exec', '-T', 'broker', 'sh', 'mqadmin', 'updateTopic',
    '-c', 'ChujianComplete', '-t', 'ChujianCompleteMessagesV1', '-r', '4', '-w', '4', '-n', 'namesrv:9876')
  const values = readSettings(file)
  console.log(`Chat: http://127.0.0.1:${values.CHAT_FRONTEND_PORT || 5190}/`)
  console.log('Source builds ran inside Linux containers. Stop preserves all data volumes.')
} else {
  run(...compose, action === 'stop' ? 'stop' : 'ps')
}
