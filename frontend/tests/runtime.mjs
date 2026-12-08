import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const candidates = [
  process.env.CHAT_JAVA_EXE,
  process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', 'java.exe'),
  path.join(root, '.tools', 'jdk-21.0.13+9', 'bin', 'java.exe'),
].filter(Boolean)

export const javaExe = candidates.find(candidate => existsSync(candidate))
if (!javaExe) throw new Error('JDK not found. Set JAVA_HOME or run scripts/java-env.ps1 first.')

export const evidenceDirectory = process.env.CHAT_EVIDENCE_DIR
  ? path.resolve(process.env.CHAT_EVIDENCE_DIR)
  : path.join(root, 'docs', 'evidence')
