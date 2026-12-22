import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, within } from '@testing-library/react'

const mockUpdateProfile = vi.hoisted(() => vi.fn())
const mockSignOut = vi.hoisted(() => vi.fn())
const mockNavigate = vi.hoisted(() => vi.fn())
const mockThemeApply = vi.hoisted(() => vi.fn())
const mockUser = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }))
const mockAssignedWorkspaces = vi.hoisted(() => ({ current: [] as Record<string, unknown>[] }))
const mockCoordinatorScope = vi.hoisted(() => vi.fn(async () => [] as unknown[]))
const mockTeamByManager = vi.hoisted(() => vi.fn(async () => [] as unknown[]))
const mockResolveRoleInfo = vi.hoisted(() => vi.fn(async () => new Map()))

vi.mock('react-router-dom', () => ({ useNavigate: () => mockNavigate }))

vi.mock('../../../core/auth/AuthContext', () => ({
  useAuth: () => ({ user: mockUser.current, signOut: mockSignOut }),
}))

vi.mock('../../../core/auth/service', () => ({
  authService: { updateProfile: mockUpdateProfile },
}))

vi.mock('../../../core/theme/store', () => ({
  themeStore: {
    apply: mockThemeApply,
    previewAccent: vi.fn(),
    resetAccent: vi.fn(),
  },
}))

vi.mock('../../../lib/ThemeContext', () => ({
  useTheme: () => {
    const seasonalActive = new Date().getMonth() === 11
    return {
      theme: seasonalActive ? 'grinch' : mockUser.current?.theme_variant ?? 'dim',
      accent: mockUser.current?.accent ?? 'blue',
      seasonalActive,
      setTheme: vi.fn(),
      setAccent: vi.fn(),
    }
  },
}))

vi.mock('../../../core/workspaces/WorkspaceContext', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Lab Central', location: 'Bloco A', color: '#6366f1', disabled_apps: [] },
    assignedWorkspaces: mockAssignedWorkspaces.current,
  }),
}))

vi.mock('../../../core/permissions/coordinatorService', () => ({
  getCoordinatorScope: mockCoordinatorScope,
  getTeamByManagerMembership: mockTeamByManager,
}))

vi.mock('../../../core/memberships/service', () => ({
  membershipService: { resolveRoleInfo: mockResolveRoleInfo },
  // buildPushUser (via ProfileSheet) consome assignedWorkspaceIds; sem
  // memberships carregadas o serviço real devolve [] (fail-closed).
  assignedWorkspaceIds: () => [],
}))

vi.mock('../../../lib/usePushNotifications', () => ({
  usePushNotifications: vi.fn(() => ({
    supported: true,
    permission: 'granted',
    subscribed: true,
    loading: false,
    error: null,
    subscribe: vi.fn(),
  })),
}))

vi.mock('../../../lib/cloudinary', () => ({
  uploadAvatarToCloudinary: vi.fn(async () => 'https://cdn/avatar.png'),
  uploadBannerToCloudinary: vi.fn(async () => 'https://cdn/banner.png'),
}))

vi.mock('../../../lib/supabase', () => ({ defaultDb: null }))

import { ProfileSheet } from '../ProfileSheet'

function baseUser(over: Record<string, unknown> = {}) {
  return {
    id: 'u-1',
    name: 'Vitor Santos',
    email: 'vitor@labhub.app',
    roleId: 'role-technician',
    status: 'active',
    is_super_admin: false,
    workspace_ids: ['ws-1'],
    accent: 'blue',
    theme_variant: 'dim',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

function renderSheet() {
  return render(<ProfileSheet open onClose={() => {}} />)
}

/** Entra no modo de edição e limpa o rascunho, para os testes de salvamento. */
function abrirEdicao() {
  fireEvent.click(screen.getByRole('button', { name: 'Alterar perfil' }))
}

/**
 * Deixa as promessas do onClick resolverem.
 * O setup global liga `vi.useFakeTimers()` (src/test/mocks.ts:63), e o
 * `waitFor` do Testing Library gira contra os timers falsos. É o mesmo motivo
 * de ProfileSheetPushTest usar `act` em vez de `waitFor`.
 */
async function settle() {
  await act(async () => {})
}

beforeEach(() => {
  mockUser.current = baseUser()
  mockAssignedWorkspaces.current = []
  mockCoordinatorScope.mockResolvedValue([])
  mockTeamByManager.mockResolvedValue([])
  mockResolveRoleInfo.mockResolvedValue(new Map())
  mockUpdateProfile.mockResolvedValue({})
  vi.clearAllMocks()
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('ProfileSheet — leitura por padrão, edição só quando pedida', () => {
  it('não mostra os campos de edição nem os botões de foto/banner', () => {
    renderSheet()
    expect(screen.queryByLabelText('Nome')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('E-mail institucional')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Alterar foto' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Alterar banner' })).not.toBeInTheDocument()
  })

  it('mostra o botão "Alterar perfil", e é ele que abre os campos', () => {
    renderSheet()
    abrirEdicao()
    expect(screen.getByLabelText('Nome')).toBeInTheDocument()
    expect(screen.getByLabelText('E-mail institucional')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alterar foto' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alterar banner' })).toBeInTheDocument()
  })

  it('Cancelar volta para a leitura e não grava nada', () => {
    renderSheet()
    abrirEdicao()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Outro Nome' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(mockUpdateProfile).not.toHaveBeenCalled()
    expect(screen.getByText('Vitor Santos')).toBeInTheDocument()
  })

  it('reabrir a edição não ressuscita o rascunho descartado', () => {
    renderSheet()
    abrirEdicao()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Rascunho' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    abrirEdicao()
    // Sem o reset, o campo abriria com 'Rascunho' e o botão Salvar já marcado
    // como alterado, com a tela em modo de edição sem ninguém ter pedido.
    expect(screen.getByLabelText('Nome')).toHaveValue('Vitor Santos')
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled()
  })
})

describe('ProfileSheet — e-mail institucional é campo separado do da conta', () => {
  it('sem institutionalEmail, diz que não foi informado em vez de mostrar o @labhub', () => {
    renderSheet()
    expect(screen.getByText('E-mail institucional não informado')).toBeInTheDocument()
    // O e-mail da conta continua visível, mas como o que é: onde se entra.
    expect(screen.getByText('vitor@labhub.app')).toBeInTheDocument()
  })

  it('com institutionalEmail, mostra o institucional e mantém o da conta como 2ª linha', () => {
    mockUser.current = baseUser({ institutionalEmail: 'vitor@univ.edu' })
    renderSheet()
    expect(screen.getByText('vitor@univ.edu')).toBeInTheDocument()
    expect(screen.getByText('vitor@labhub.app')).toBeInTheDocument()
  })

  it('não repete a mesma linha quando institucional e da conta coincidem', () => {
    mockUser.current = baseUser({ institutionalEmail: 'vitor@labhub.app' })
    renderSheet()
    expect(screen.getAllByText('vitor@labhub.app')).toHaveLength(1)
  })

  it('salva o institucional sem tocar no e-mail da conta', async () => {
    renderSheet()
    abrirEdicao()
    fireEvent.change(screen.getByLabelText('E-mail institucional'), {
      target: { value: 'vitor@univ.edu' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await settle()
    // `email` fora da chamada: sobrescrevê-lo desincronizaria o profile do
    // auth.users e quebraria a busca de conta do admin.
    expect(mockUpdateProfile).toHaveBeenCalledWith({
      name: 'Vitor Santos',
      institutionalEmail: 'vitor@univ.edu',
    })
  })

  it('limpar o campo grava null, não string vazia', async () => {
    mockUser.current = baseUser({ institutionalEmail: 'vitor@univ.edu' })
    renderSheet()
    abrirEdicao()
    fireEvent.change(screen.getByLabelText('E-mail institucional'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({
      name: 'Vitor Santos',
      institutionalEmail: null,
    })
  })

  it('recusa e-mail institucional inválido e não grava', async () => {
    renderSheet()
    abrirEdicao()
    fireEvent.change(screen.getByLabelText('E-mail institucional'), {
      target: { value: 'nao-e-email' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await settle()
    expect(screen.getByText('E-mail institucional inválido')).toBeInTheDocument()
    expect(mockUpdateProfile).not.toHaveBeenCalled()
  })

  it('recusa nome vazio', async () => {
    renderSheet()
    abrirEdicao()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await settle()
    expect(screen.getByText('O nome não pode ficar vazio')).toBeInTheDocument()
    expect(mockUpdateProfile).not.toHaveBeenCalled()
  })

  it('permite ativar a sobreposição natalina do banner em Editar perfil', async () => {
    renderSheet()
    abrirEdicao()
    const toggle = screen.getByRole('switch', { name: 'Sobreposição natalina do banner' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await settle()
    expect(mockUpdateProfile).toHaveBeenCalledWith({
      name: 'Vitor Santos',
      institutionalEmail: null,
      banner_overlay_enabled: true,
    })
  })

  it('Salvar começa desabilitado e só habilita com alteração real', () => {
    renderSheet()
    abrirEdicao()
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled()
    // Só espaços não contam como alteração: trimmed() é o mesmo valor.
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Vitor Santos ' } })
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Vitor S.' } })
    expect(screen.getByRole('button', { name: 'Salvar' })).toBeEnabled()
  })
})

describe('ProfileSheet — seções', () => {
  it('Agrupa em Aparência, Conta e Administração, e o Sair fica por último', () => {
    mockUser.current = baseUser({ is_super_admin: true })
    renderSheet()
    const titulos = ['Personalização', 'Aparência', 'Conta', 'Administração']
    for (const t of titulos) expect(screen.getByText(t)).toBeInTheDocument()

    // Sair da conta é a última coisa focável da folha.
    const botoes = screen.getAllByRole('button')
    expect(botoes[botoes.length - 1]).toHaveAttribute('id', 'btn-logout')
  })

  it('abre a área dedicada de Aparência pelo botão principal', () => {
    renderSheet()
    fireEvent.click(screen.getByRole('button', { name: /Aparência/ }))
    expect(screen.getByText('Personalize o visual do LabHub')).toBeInTheDocument()
  })

  it('esconde a seção de Administração para quem não é super admin', () => {
    renderSheet()
    expect(screen.queryByText('Administração')).not.toBeInTheDocument()
    expect(screen.queryByText('Configurações do Admin')).not.toBeInTheDocument()
  })

})

describe('ProfileSheet — equipe gerenciada no perfil', () => {
  function userComVinculo(roleId: string) {
    return baseUser({
      membershipsLoaded: true,
      memberships: [{ id: 'm-1', workspace_id: 'ws-1', role_id: roleId, status: 'active', profile_id: 'u-1' }],
    })
  }

  beforeEach(() => {
    mockAssignedWorkspaces.current = [
      { id: 'ws-1', name: 'Lab Central', location: 'Bloco A', color: '#6366f1', disabled_apps: [] },
    ]
  })

  it('coordenador vê as bolinhas das lideranças e das equipes na unidade', async () => {
    mockUser.current = userComVinculo('role-coordinator')
    mockResolveRoleInfo.mockResolvedValue(new Map([['role-coordinator', { slug: 'coordinator', name: 'Coordenador Multiunidade' }]]))
    mockCoordinatorScope.mockResolvedValue([
      {
        coordination: { id: 'm-1', workspace_id: 'ws-1', profile_id: 'u-1' },
        unitId: 'ws-1',
        unitName: 'Lab Central',
        leaders: [
          {
            leadership: { id: 'm-2', workspace_id: 'ws-1', profile_id: 'u-2' },
            profile: { id: 'u-2', name: 'Lia Lider', avatar: 'https://cdn/lia.png' },
            members: [
              { membership: { id: 'm-3', workspace_id: 'ws-1', profile_id: 'u-3' }, profile: { id: 'u-3', name: 'Teo Tecnico' } },
            ],
          },
        ],
      },
    ])
    renderSheet()
    await settle()
    expect(screen.getByText('Gerencia 2 pessoas')).toBeInTheDocument()
    expect(screen.getByAltText('Lia Lider')).toBeInTheDocument()
    expect(screen.getByTitle('Teo Tecnico')).toBeInTheDocument()
  })

  it('coordenador que também lidera vê sua equipe além das equipes coordenadas', async () => {
    mockUser.current = baseUser({
      membershipsLoaded: true,
      memberships: [
        { id: 'm-coord', workspace_id: 'ws-1', role_id: 'role-coordinator', status: 'active', profile_id: 'u-1' },
        { id: 'm-leader', workspace_id: 'ws-1', role_id: 'role-lider', status: 'active', profile_id: 'u-1' },
      ],
    })
    mockResolveRoleInfo.mockResolvedValue(new Map([
      ['role-coordinator', { slug: 'coordinator', name: 'Coordenador Multiunidade' }],
      ['role-lider', { slug: 'lider', name: 'Liderança' }],
    ]))
    mockCoordinatorScope.mockResolvedValue([
      {
        coordination: { id: 'm-coord', workspace_id: 'ws-1', profile_id: 'u-1' },
        unitId: 'ws-1',
        unitName: 'Lab Central',
        leaders: [{
          leadership: { id: 'm-other-leader', workspace_id: 'ws-1', profile_id: 'u-2' },
          profile: { id: 'u-2', name: 'Outra Liderança' },
          members: [{ membership: { id: 'm-other-member', workspace_id: 'ws-1', profile_id: 'u-3' }, profile: { id: 'u-3', name: 'Pessoa Coordenada' } }],
        }],
      },
    ])
    mockTeamByManager.mockResolvedValue([
      { membership: { id: 'm-own-team', workspace_id: 'ws-1', profile_id: 'u-4' }, profile: { id: 'u-4', name: 'Equipe Própria' } },
    ])
    renderSheet()
    await settle()
    expect(mockTeamByManager).toHaveBeenCalledWith('m-leader')
    expect(screen.getByText('Gerencia 3 pessoas')).toBeInTheDocument()
    expect(screen.getByTitle('Equipe Própria')).toBeInTheDocument()
  })

  it('liderança vê as bolinhas da própria equipe', async () => {
    mockUser.current = userComVinculo('role-lider')
    mockResolveRoleInfo.mockResolvedValue(new Map([['role-lider', { slug: 'lider', name: 'Liderança' }]]))
    mockTeamByManager.mockResolvedValue([
      { membership: { id: 'm-4', workspace_id: 'ws-1', profile_id: 'u-4' }, profile: { id: 'u-4', name: 'Ana Apoio', avatar: 'https://cdn/ana.png' } },
    ])
    renderSheet()
    await settle()
    expect(mockTeamByManager).toHaveBeenCalledWith('m-1')
    expect(screen.getByText('Gerencia 1 pessoa')).toBeInTheDocument()
    expect(screen.getByAltText('Ana Apoio')).toBeInTheDocument()
  })

  it('quem não gerencia ninguém não vê bolinhas', async () => {
    mockUser.current = userComVinculo('role-tec')
    mockResolveRoleInfo.mockResolvedValue(new Map([['role-tec', { slug: 'tec', name: 'Técnico' }]]))
    renderSheet()
    await settle()
    expect(screen.queryByText(/Gerencia/)).not.toBeInTheDocument()
    expect(mockTeamByManager).not.toHaveBeenCalled()
  })
})

describe('ProfileSheet — acessibilidade e alvos de toque', () => {
  it('todo botão do CONTEÚDO tem pelo menos 44px de altura', () => {
    mockUser.current = baseUser({ is_super_admin: true })
    renderSheet()
    abrirEdicao()
    // Só o conteúdo da folha. O botão de fechar vem do BottomSheet, que é
    // compartilhado por todas as folhas: mexer nele é outra mudança, com
    // outro alcance. Aqui o alvo mínimo é do que este arquivo controla.
    const conteudo = within(screen.getByTestId('perfil-conteudo'))
    const botoes = conteudo.getAllByRole('button')
    expect(botoes.length).toBeGreaterThan(5)
    for (const b of botoes) {
      const cls = b.className
      expect(
        /min-h-11|\bh-11\b/.test(cls),
        `alvo pequeno: "${b.textContent?.trim().slice(0, 30) || b.getAttribute('aria-label')}" -> ${cls}`,
      ).toBe(true)
    }
  })

  it('os botões de foto e banner têm nome acessível (não só title)', () => {
    renderSheet()
    abrirEdicao()
    expect(screen.getByRole('button', { name: 'Alterar foto' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Alterar banner' })).toBeInTheDocument()
  })



})
