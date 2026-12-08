import { execFileSync } from 'node:child_process'
import path from 'node:path'

export default async function globalSetup() {
  if (process.env.E2E_REUSE_STACK === '1') return
  execFileSync('bash', [path.resolve(__dirname, 'stack/start.sh')], { stdio: 'inherit' })
}
