import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter, useNavigate } from 'react-router-dom'
import OnboardingTour from '../OnboardingTour'
import { OnboardingPromptProvider, useSuppressStartupPrompts } from '../../platform/Onboarding/onboardingState'
import { GRINCH_ACCENT_BLOCKED_MESSAGE, SEASONAL_THEME_BLOCKED_MESSAGE } from '../../core/theme/seasonal'

const auth = vi.hoisted(() => ({
  value: { user: null as null | { id: string; status: string; is_super_admin: boolean }, loading: false },
}))
const visibility = vi.hoisted(() => vi.fn(() => ({ isVisible: () => false })))
const themeActions = vi.hoisted(() => ({ setTheme: vi.fn(), setAccent: vi.fn() }))
const mockSeasonalTheme = vi.hoisted(() => ({ current: null as 'grinch' | 'anono' | 'halloween' | null }))
vi.mock('../../core/auth/AuthContext', () => ({ useAuth: () => auth.value }))
vi.mock('../../lib/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'light',
    accent: 'blue',
    seasonalTheme: mockSeasonalTheme.current,
    seasonalActive: new Date().getMonth() === 11 || mockSeasonalTheme.current !== null,
    ...themeActions,
  }),
}))
vi.mock('../../core/permissions/useModuleVisibility', () => ({ useModuleVisibilities: visibility }))

const user = (status: string) => ({ id: 'qa-onboarding', status, is_super_admin: false })
const title = /Personalize sua aparência/
const restart = () => (window as Window & { __restartOnboardingTour?: () => void }).__restartOnboardingTour

function Tree({ path = '/' }: { path?: string }) {
  return <MemoryRouter initialEntries={[path]}><OnboardingPromptProvider><Navigation /><OnboardingTour /><StartupPrompt /></OnboardingPromptProvider></MemoryRouter>
}
function StartupPrompt() {
  const suppressed = useSuppressStartupPrompts()
  return suppressed ? null : <div data-testid="startup-prompt" />
}
function Navigation() {
  const navigate = useNavigate()
  return <button onClick={() => navigate('/')}>Abrir início</button>
}

beforeEach(() => {
  localStorage.clear()
  auth.value = { user: null, loading: false }
  vi.clearAllMocks()
  mockSeasonalTheme.current = null
  vi.useRealTimers()
})

describe('onboarding global — autorização e rota', () => {
  it.each(['pending', 'rejected', 'blocked'])('não monta tour nem consulta permissões para status %s', status => {
    auth.value.user = user(status)
    render(<Tree />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(visibility).not.toHaveBeenCalled()
    expect(restart()).toBeUndefined()
  })

  it('não monta enquanto autenticação está carregando', () => {
    auth.value = { user: user('active'), loading: true }
    render(<Tree />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(visibility).not.toHaveBeenCalled()
  })

  it('aguarda aprovação e a saída da tela de celebração antes de iniciar', () => {
    auth.value.user = user('pending')
    const { rerender } = render(<Tree path="/approval-pending" />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    auth.value.user = user('active')
    rerender(<Tree path="/approval-pending" />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(visibility).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Abrir início'))
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(restart()).toBeTypeOf('function')
    auth.value.user = null
    rerender(<Tree path="/approval-pending" />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(restart()).toBeUndefined()
  })

  it.each(['/login', '/approval-pending/', '/chamados-publico/sala'])('não exibe o onboarding global na rota %s', path => {
    auth.value.user = user('active')
    render(<Tree path={path} />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(visibility).not.toHaveBeenCalled()
  })
})

describe('onboarding — bloqueio sazonal das cores', () => {
  it('exibe as cores confiscadas como bloqueadas em dezembro e informa o motivo', () => {
    vi.setSystemTime(new Date('2026-12-15T15:00:00Z'))
    auth.value.user = user('active')
    render(<Tree />)

    for (const nome of ['Esmeralda', 'Ciano', 'Azul', 'Roxo']) {
      const button = screen.getByRole('button', { name: nome })
      expect(button).toHaveAttribute('aria-disabled', 'true')
      expect(button).toHaveAttribute('aria-describedby', 'ot-grinch-accent-lock-desc')
      expect(button).toHaveClass('locked')
      expect(button).toHaveAttribute('title', GRINCH_ACCENT_BLOCKED_MESSAGE)
    }

    fireEvent.click(screen.getByRole('button', { name: 'Roxo' }))
    expect(screen.getByRole('status')).toHaveTextContent(GRINCH_ACCENT_BLOCKED_MESSAGE)
  })

  it('no Ano Novo bloqueia aparência e cores até o fim do evento', () => {
    vi.setSystemTime(new Date('2027-01-05T15:00:00Z'))
    mockSeasonalTheme.current = 'anono'
    auth.value.user = user('active')
    render(<Tree />)

    const dark = screen.getByRole('button', { name: /Dark/ })
    expect(dark).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(dark)
    expect(themeActions.setTheme).not.toHaveBeenCalled()
    expect(screen.getByRole('status')).toHaveTextContent(SEASONAL_THEME_BLOCKED_MESSAGE)

    const purple = screen.getByRole('button', { name: 'Roxo' })
    expect(purple).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(purple)
    expect(themeActions.setAccent).not.toHaveBeenCalled()
  })

  it('libera a seleção de cores após o fim do evento sazonal', () => {
    vi.setSystemTime(new Date('2027-01-11T15:00:00Z'))
    auth.value.user = user('active')
    render(<Tree />)

    const purple = screen.getByRole('button', { name: 'Roxo' })
    expect(purple).toHaveAttribute('aria-disabled', 'false')
    expect(purple).not.toHaveClass('locked')
    fireEvent.click(purple)
    expect(themeActions.setAccent).toHaveBeenCalledWith('purple')
  })
})

describe('onboarding único — sequência dos avisos', () => {
  it('oculta avisos durante o tour e libera ao pular, sem reiniciar ao navegar', () => {
    auth.value.user = user('active')
    render(<Tree />)
    expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.queryByTestId('startup-prompt')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Pular' }))
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(screen.getByTestId('startup-prompt')).toBeInTheDocument()
    expect(localStorage.getItem('onboardingCompleted_qa-onboarding')).toBe('true')
  })

  it('respeita conclusão do tour legado sem obrigar usuários antigos a repetir', () => {
    localStorage.setItem('labhub_onboarding_done_qa-onboarding', 'true')
    auth.value.user = user('active')
    render(<Tree />)
    expect(screen.queryByText(title)).not.toBeInTheDocument()
    expect(screen.getByTestId('startup-prompt')).toBeInTheDocument()
  })
})
