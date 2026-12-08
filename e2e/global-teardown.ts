import { execFileSync } from 'node:child_process'
import path from 'node:path'

export default async function globalTeardown() {
  if (process.env.E2E_REUSE_STACK === '1' || process.env.E2E_KEEP_STACK === '1') return
  execFileSync('bash', [path.resolve(__dirname, 'stack/stop.sh')], { stdio: 'inherit' })
}
