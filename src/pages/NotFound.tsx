import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/Button'

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 text-center">
      <p className="text-6xl font-semibold text-orange">404</p>
      <p className="text-muted">Página não encontrada.</p>
      <Link to="/">
        <Button variant="light">Voltar ao início</Button>
      </Link>
    </div>
  )
}
