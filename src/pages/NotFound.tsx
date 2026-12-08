import { Link } from 'react-router-dom'

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <p className="text-6xl font-semibold text-orange">404</p>
      <p className="text-muted">Página não encontrada.</p>
      <Link
        to="/"
        className="inline-flex h-10 items-center justify-center rounded-full bg-white px-5 text-sm font-medium text-ink transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange/60"
      >
        Voltar ao início
      </Link>
    </div>
  )
}
