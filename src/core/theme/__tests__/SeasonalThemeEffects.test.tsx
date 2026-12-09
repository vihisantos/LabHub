import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { useTheme } from '../../../lib/ThemeContext'
import { SeasonalThemeEffects } from '../SeasonalThemeEffects'

vi.mock('../../../lib/ThemeContext', () => ({
  useTheme: vi.fn(),
}))

const mockedUseTheme = vi.mocked(useTheme)

describe('SeasonalThemeEffects', () => {
  beforeEach(() => {
    cleanup()
    localStorage.clear()
    mockedUseTheme.mockReset()
  })

  it('não renderiza efeitos quando a preferência está desativada', () => {
    mockedUseTheme.mockReturnValue({ theme: 'grinch' } as ReturnType<typeof useTheme>)
    render(<SeasonalThemeEffects />)
    expect(screen.queryByRole('presentation')).not.toBeInTheDocument()
    expect(document.querySelector('.labhub-seasonal-snowflake')).not.toBeInTheDocument()
  })

  it('renderiza neve no GrinchHub quando ativada localmente', () => {
    localStorage.setItem('labhub:seasonal-effects-enabled', 'true')
    mockedUseTheme.mockReturnValue({ theme: 'grinch' } as ReturnType<typeof useTheme>)
    const { container } = render(<SeasonalThemeEffects />)
    expect(container.querySelectorAll('.labhub-seasonal-snowflake')).toHaveLength(28)
  })

  it('não renderiza neve em outro tema, mesmo com a preferência ativada', () => {
    localStorage.setItem('labhub:seasonal-effects-enabled', 'true')
    mockedUseTheme.mockReturnValue({ theme: 'dark' } as ReturnType<typeof useTheme>)
    const { container } = render(<SeasonalThemeEffects />)
    expect(container.querySelector('.labhub-seasonal-snowflake')).not.toBeInTheDocument()
  })

  it('atualiza o efeito quando o switch emite uma mudança local', async () => {
    mockedUseTheme.mockReturnValue({ theme: 'grinch' } as ReturnType<typeof useTheme>)
    const { container } = render(<SeasonalThemeEffects />)
    expect(container.querySelector('.labhub-seasonal-snowflake')).not.toBeInTheDocument()

    localStorage.setItem('labhub:seasonal-effects-enabled', 'true')
    act(() => {
      window.dispatchEvent(new CustomEvent('labhub:seasonal-effects-change', { detail: true }))
    })

    await waitFor(() => {
      expect(container.querySelectorAll('.labhub-seasonal-snowflake')).toHaveLength(28)
    })
  })
})
