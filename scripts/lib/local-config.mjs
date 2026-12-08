import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync, appendFileSync, chmodSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../../', import.meta.url))
export const envFile = path.resolve(process.env.CHAT_CLUSTER_ENV_FILE || path.join(root, '.tools/cluster.env'))

export function readSettings(file = envFile) {
  const values = {}
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line.trim() || line.trimStart().startsWith('#')) continue
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line)
      if (!match) throw new Error('Invalid local environment file; expected KEY=value')
      values[match[1]] = match[2]
    }
  }
  return { ...values, ...process.env }
}

export function composeArgs(file = envFile) {
  return ['compose', '--env-file', file, '-f', path.join(root, 'deploy/cluster-compose.yaml')]
}

export function initializeSettings(file = envFile, { project, portBase } = {}) {
  const projectName = project || 'chujian-chat-complete'
  if (!/^[a-z][a-z0-9-]{2,50}$/.test(projectName)) throw new Error('Invalid Compose project name')
  if (portBase !== undefined && (!Number.isInteger(portBase) || portBase < 1024 || portBase > 65529)) {
    throw new Error('Port base must be an integer between 1024 and 65529')
  }
  mkdirSync(path.dirname(file), { recursive: true })
  if (!existsSync(file)) {
    const volumes = execFileSync('docker', ['volume', 'ls', '--filter',
      `label=com.docker.compose.project=${projectName}`, '--format', '{{.Name}}'],
    { encoding: 'utf8', windowsHide: true }).trim()
    if (volumes) throw new Error('Existing data volumes found. Restore their original environment file.')
    const lines = [
      `CHAT_CLUSTER_PROJECT=${projectName}`,
      `CHAT_CLUSTER_IMAGE_TAG=${projectName === 'chujian-chat-complete' ? 'complete' : projectName}`,
      `CHAT_CLUSTER_DB_PASSWORD=${randomBytes(24).toString('hex')}`,
      `CHAT_CLUSTER_DB_ROOT_PASSWORD=${randomBytes(24).toString('hex')}`,
    ]
    if (portBase !== undefined) {
      const names = ['FRONTEND', 'A_HTTP', 'A_WS', 'B_HTTP', 'B_WS', 'MYSQL', 'REDIS']
      names.forEach((name, index) => lines.push(`CHAT_${name}_PORT=${portBase + index}`))
    }
    writeFileSync(file, lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
  }
  const stored = readSettings(file)
  if (project && stored.CHAT_CLUSTER_PROJECT && stored.CHAT_CLUSTER_PROJECT !== project) {
    throw new Error('Existing environment belongs to a different Compose project')
  }
  if (!stored.CHAT_CLUSTER_OPS_TOKEN) {
    appendFileSync(file, `\nCHAT_CLUSTER_OPS_TOKEN=${randomBytes(24).toString('hex')}\n`, { mode: 0o600 })
  }
  if (process.platform !== 'win32') chmodSync(file, 0o600)
}
