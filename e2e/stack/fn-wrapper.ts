// Sobe uma Edge Function (que usa Deno.serve sem porta) numa porta definida
// por FN_PORT, para o gateway E2E fazer proxy. SOMENTE PARA TESTES.
// Uso: FN_PORT=54324 FN_ENTRY=/abs/path/index.ts deno run -A fn-wrapper.ts
const port = Number(Deno.env.get('FN_PORT') ?? '54324')
const entry = Deno.env.get('FN_ENTRY')
if (!entry) throw new Error('FN_ENTRY não definido')

const originalServe = Deno.serve.bind(Deno)
type Handler = (req: Request) => Response | Promise<Response>
const patched = (...args: unknown[]) => {
  const handler = (args.find((a) => typeof a === 'function') ??
    (args[0] as { handler?: Handler } | undefined)?.handler) as Handler
  return originalServe({ port, hostname: '127.0.0.1', onListen: () => console.log(`[fn] ouvindo em :${port}`) }, handler)
}
Object.defineProperty(Deno, 'serve', { value: patched, configurable: true, writable: true })

await import(entry.startsWith('file://') ? entry : `file://${entry}`)
