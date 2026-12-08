import { render, screen } from '@testing-library/react'
import { TrendBadge } from './Badge'

describe('TrendBadge', () => {
  it('formata a variação em pt-BR', () => {
    render(<TrendBadge value={12.34} />)
    expect(screen.getByText('12,3%')).toBeInTheDocument()
  })
  it('limita a exibição a "> 999%"', () => {
    render(<TrendBadge value={-4900} />)
    expect(screen.getByText('> 999%')).toBeInTheDocument()
  })
  it('não renderiza sem valor', () => {
    const { container } = render(<TrendBadge value={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
