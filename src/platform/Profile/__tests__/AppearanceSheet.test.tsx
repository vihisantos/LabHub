import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, act } from '@testing-library/react'

const mockUpdateProfile = vi.hoisted(() => vi.fn())
const mockUser = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const mockSeason = vi.hoisted(() => ({
  current: {
    events: [{ id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch', enabled: true }],
    activeEvent: null as Record<string, unknown> | null,
    activeTheme: null as string | null,
    loaded: true,
  },
}))

vi.mock('../../../core/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser.current }) }))
vi.mock('../../../core/auth/service', () => ({ authService: { updateProfile: mockUpdateProfile } }))
vi.mock('../../../core/theme/store', () => ({
  themeStore: { apply: vi.fn(), previewAccent: vi.fn(), resetAccent: vi.fn() },
}))
vi.mock('../../../lib/ThemeContext', () => ({
  useTheme: () => ({
    theme: mockUser.current?.seasonal_theme_preference ?? mockUser.current?.theme_variant ?? 'dim',
    accent: mockUser.current?.accent ?? 'blue',
    seasonalActive: !!mockSeason.current.activeEvent,
  }),
}))
vi.mock('../../../core/theme/seasonalThemeService', () => ({
  seasonalThemeService: {
    getState: () => mockSeason.current,
    subscribe: () => () => {},
  },
}))

import { AppearanceSheet } from '../AppearanceSheet'

function user(isSuperAdmin = false, extra: Record<string, unknown> = {}) {
  return {
    id: 'u-1', is_super_admin: isSuperAdmin, accent: 'blue', theme_variant: 'dim',
    seasonal_theme_preference: null, ...extra,
  }
}

async function settle() { await act(async () => {}) }

beforeEach(() => {
  mockUser.current = user()
  mockSeason.current = {
    events: [{ id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch', enabled: true }],
    activeEvent: null,
    activeTheme: null,
    loaded: true,
  }
  mockUpdateProfile.mockResolvedValue({})
  vi.clearAllMocks()
})

describe('AppearanceSheet', () => {
  it('organiza aparência padrão, cores e temas especiais', () => {
    render(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getByText('Aparência padrão')).toBeInTheDocument()
    expect(screen.getByText('Cores de destaque')).toBeInTheDocument()
    expect(screen.getByText('Temas especiais')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sutil' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Roxo' })).toBeInTheDocument()
  })

  it('mostra temas sazonais somente para o admin absoluto', () => {
    const { rerender } = render(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.queryByText('Temas sazonais')).not.toBeInTheDocument()
    mockUser.current = user(true)
    rerender(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getByText('Temas sazonais')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'GrinchHub' })).toBeInTheDocument()
  })

  it('salva GrinchHub como preferência pessoal do admin, sem controle global', async () => {
    mockUser.current = user(true)
    render(<AppearanceSheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'GrinchHub' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({ seasonal_theme_preference: 'grinch' })
    expect(screen.queryByText('Controle do evento')).not.toBeInTheDocument()
    expect(screen.queryByText('Aplicar controle sazonal')).not.toBeInTheDocument()
  })

  it('ao escolher uma aparência padrão, remove a escolha sazonal pessoal', async () => {
    mockUser.current = user(true, { seasonal_theme_preference: 'grinch' })
    render(<AppearanceSheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Escuro' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({ theme_variant: 'dark', seasonal_theme_preference: null })
  })

  it('permite limpar a escolha sazonal pessoal e voltar ao tema padrão', async () => {
    mockUser.current = user(true, { seasonal_theme_preference: 'grinch' })
    render(<AppearanceSheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Usar minha aparência padrão' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({ seasonal_theme_preference: null })
  })

  it('durante GrinchHub bloqueia todas as opções com a mensagem exclusiva', () => {
    mockSeason.current.activeEvent = { id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch' }
    mockSeason.current.activeTheme = 'grinch'
    render(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getAllByText('CONFISCADO PELO GRINCH').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('button', { name: 'Sutil' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Roxo' })).not.toBeInTheDocument()
  })

  it('salva Ano Novo como preferência pessoal do admin', async () => {
    mockUser.current = user(true)
    mockSeason.current.events = [
      { id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch', enabled: true },
      { id: 'anono', label: 'Ano Novo', theme_key: 'anono', enabled: true },
    ]
    render(<AppearanceSheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ano Novo' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({ seasonal_theme_preference: 'anono' })
  })

  it('salva Halloween como preferência pessoal do admin', async () => {
    mockUser.current = user(true)
    mockSeason.current.events = [
      { id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch', enabled: true },
      { id: 'halloween', label: 'Halloween', theme_key: 'halloween', enabled: true },
    ]
    render(<AppearanceSheet open onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Halloween' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({ seasonal_theme_preference: 'halloween' })
  })

  it('durante o Halloween bloqueia todas as opções com a mensagem do evento', () => {
    mockSeason.current.activeEvent = { id: 'halloween', label: 'Halloween', theme_key: 'halloween', lock_message: 'DOCES OU TRAVESSURAS' }
    mockSeason.current.activeTheme = 'halloween'
    render(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getAllByText('DOCES OU TRAVESSURAS').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('button', { name: 'Sutil' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Roxo' })).not.toBeInTheDocument()
  })

  it('durante o Ano Novo bloqueia todas as opções com a mensagem do evento', () => {
    mockSeason.current.activeEvent = { id: 'anono', label: 'Ano Novo', theme_key: 'anono', lock_message: 'O ANO NOVO TOMOU CONTA' }
    mockSeason.current.activeTheme = 'anono'
    render(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getAllByText('O ANO NOVO TOMOU CONTA').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByRole('button', { name: 'Sutil' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Roxo' })).not.toBeInTheDocument()
  })

  it('usa mensagem padrão ou personalizada para eventos que não são GrinchHub', () => {
    mockSeason.current.activeEvent = { id: 'halloween', label: 'Halloween', theme_key: 'grinch', lock_message: null }
    mockSeason.current.activeTheme = 'grinch'
    const { rerender } = render(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getAllByText('BLOQUEADO POR EVENTO').length).toBeGreaterThanOrEqual(1)
    mockSeason.current.activeEvent = { id: 'easter', label: 'Páscoa', theme_key: 'grinch', lock_message: 'O COELHO COMEU' }
    rerender(<AppearanceSheet open onClose={() => {}} />)
    expect(screen.getAllByText('O COELHO COMEU').length).toBeGreaterThanOrEqual(1)
  })
})
