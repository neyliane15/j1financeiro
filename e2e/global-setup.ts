import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export default async function globalSetup() {
  if (process.env.E2E_REUSE_STACK === '1') return
  execFileSync('bash', [path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'stack/start.sh')], { stdio: 'inherit' })
}
