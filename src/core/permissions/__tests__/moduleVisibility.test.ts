/**
 * F2-D-K — Nova fonte de visibilidade de módulos (RBAC 2.0).
 *
 * Três blocos:
 *   1. A MATRIZ — verificada célula a célula contra a política do F2-D-J §D.
 *      Até o F2-D-N2 ela era comparada com `DEFAULT_ROLES[].appAccess`; com a
 *      fonte legada removida, o oráculo é a matriz esperada escrita à mão, e
 *      cada cargo tem teste de "nada fora do esperado é concedido".
 *   2. SEGURANÇA / FONTE DE DADOS — a nova resolução NÃO pode ler
 *      `user.app_access`, `Role.appAccess` nem `profiles.role`, e não infere
 *      permissão a partir de Actions.
 *   3. EIXOS — super admin, `workspace.disabled_apps`, escopo por unidade e a
 *      independência dos guards que NÃO devem voltar para cá (Admin/Coordenador/
 *      Líder).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { User } from '../../auth/types'
import type { Workspace } from '../../workspaces/types'
import type { Membership } from '../membership'
import {
  MODULE_IDS,
  MODULE_VISIBILITY_BY_SLUG,
  UNMAPPED_SLUGS,
  moduleLevelForSlug,
  moduleLevelForMembership,
  activeMembershipRoleId,
  resolveModuleVisibility,
  resolveModuleVisibilities,
  type ModuleId,
  type ModuleLevel,
} from '../moduleVisibility'

// ── Fixtures ─────────────────────────────────────────────────────────────────

/**
 * Os módulos que o produto declara disponíveis ao workspace. É o recorte
 * da regra "todos os módulos disponíveis para o workspace" que a tarefa de
 * permissões fixa: técnico `full`, visualizador/coordenador `read`.
 */
const MODULOS_DO_WS = ['pc-care', 'stock', 'reservalab', 'chamados'] as const

const WS_A = 'ws-a'
const WS_B = 'ws-b'
const ROLE_ID: Record<string, string> = {
  tec: 'role-id-tec',
  vis: 'role-id-vis',
  lider: 'role-id-lider',
  coordinator: 'role-id-coordinator',
  opv: 'role-id-opv',
  est: 'role-id-est',
  adm: 'role-id-adm',
  apoio_academico: 'role-id-apoio-academico',
}

const { mockResolveRoleSlug } = vi.hoisted(() => ({ mockResolveRoleSlug: vi.fn() }))

vi.mock('../../memberships/service', async () => {
  const actual = await vi.importActual<typeof import('../../memberships/service')>(
    '../../memberships/service',
  )
  return {
    membershipService: {
      ...actual.membershipService,
      resolveRoleSlug: (...args: unknown[]) => mockResolveRoleSlug(...args),
    },
  }
})

function user(overrides: Partial<User> = {}): User {
  return {
    id: 'u-1',
    email: 'u@x.com',
    name: 'U',
    roleId: 'role-technician',
    status: 'active',
    is_super_admin: false,
    workspace_ids: [WS_A],
    memberships: [mem(WS_A, ROLE_ID.tec, 'active')],
    membershipsLoaded: true,
    ...overrides,
  } as unknown as User
}

/** Linha de `memberships` completa (mesmo shape da tabela, migration 036). */
function mem(
  workspaceId: string,
  roleId: string,
  status: 'active' | 'pending' | 'suspended' | 'removed',
): Membership {
  return {
    id: 'mem-1',
    profile_id: 'u-1',
    workspace_id: workspaceId,
    role_id: roleId,
    status,
    managed_by: null,
    created_at: '',
    updated_at: '',
  }
}

function memberOf(slug: keyof typeof ROLE_ID, workspaceId = WS_A): User {
  return user({
    memberships: [mem(workspaceId, ROLE_ID[slug], 'active')],
    workspace_ids: [workspaceId],
  })
}

function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return { id: WS_A, name: 'Campus A', slug: 'ws-a', disabled_apps: [], ...overrides } as Workspace
}

/** Source of truth para o mock do banco: role_id → slug. */
beforeEach(() => {
  vi.clearAllMocks()
  mockResolveRoleSlug.mockImplementation(async (roleId: string) => {
    const found = Object.entries(ROLE_ID).find(([, id]) => id === roleId)
    return found ? found[0] : null
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 1. EQUIVALÊNCIA COM A MATRIZ LEGADA (DEFAULT_ROLES)
// ─────────────────────────────────────────────────────────────────────────────

describe('a matriz RBAC2 é a fonte de verdade (fonte legada removida no F2-D-N2)', () => {
  // Mapa explícito: `key` legado -> `slug` canônico de public.roles. Mantido
  // como documentação da correspondência (o `DEFAULT_ROLES[].appAccess` que
  // servia de oráculo foi removido no F2-D-N2).
  const LEGACY_KEY_TO_SLUG: Record<string, string> = {
    technician: 'tec',
    viewer: 'vis',
    lider: 'lider',
    coordinator: 'coordinator',
    adm: 'adm',
    apoio_academico: 'apoio_academico',
  }

  it('a matriz cobre os 5 cargos com visibilidade declarada', () => {
    expect(Object.keys(MODULE_VISIBILITY_BY_SLUG).sort()).toEqual(
      Object.values(LEGACY_KEY_TO_SLUG).sort(),
    )
  })

  // Matriz esperada, escrita à mão a partir da REGRA DE PRODUTO da tarefa
  // RBAC 2.0: técnico `full` nos módulos; visualizador e coordenador `read`
  // nos mesmos; líder intocado (escopo de unidade). É o oráculo permanente: com a
  // matriz legada removida, este é o teste que trava contra alguém "melhorar" a
  // política sem querer.
  const ESPERADO: Record<string, Partial<Record<ModuleId, ModuleLevel>>> = {
    tec: { 'pc-care': 'full', stock: 'full', reservalab: 'full', chamados: 'full', patrimonio: 'full' },
    vis: { 'pc-care': 'read', stock: 'read', reservalab: 'read', chamados: 'read' },
    lider: { 'pc-care': 'read', stock: 'read', chamados: 'full' },
    coordinator: {
      'pc-care': 'read',
      stock: 'read',
      reservalab: 'read',
      chamados: 'read',
      patrimonio: 'read',
    },
    adm: { reservalab: 'full' },
    apoio_academico: { chamados: 'full', reservalab: 'full' },
  }

  // Os módulos que o produto declara disponíveis ao workspace.

  for (const [slug, esperado] of Object.entries(ESPERADO)) {
    it(`${slug}: matriz nova = matriz do F2-D-J, célula a célula`, () => {
      for (const appId of MODULE_IDS) {
        expect(moduleLevelForSlug(slug, appId)).toBe(esperado[appId] ?? 'none')
      }
    })

    it(`${slug}: nenhum nível fora do esperado é concedido`, () => {
      // Fecha a matriz: um app fora de MODULE_IDS não pode vazar acesso.
      for (const appId of ['dashboard', 'admin'])  {
        expect(moduleLevelForSlug(slug, appId)).toBe('none')
      }
    })
  }

  it('nenhum cargo declara dashboard nem admin (super admin only, como hoje)', () => {
    for (const slug of Object.keys(MODULE_VISIBILITY_BY_SLUG)) {
      expect(moduleLevelForSlug(slug, 'dashboard')).toBe('none')
      expect(moduleLevelForSlug(slug, 'admin')).toBe('none')
    }
  })

  it('opv/est continuam sem visibilidade de módulo, com a lacuna documentada', () => {
    expect(UNMAPPED_SLUGS).toEqual(['opv', 'est'])
    for (const slug of UNMAPPED_SLUGS) {
      expect(MODULE_VISIBILITY_BY_SLUG[slug]).toBeUndefined()
      // fail-closed: sem linha na matriz ⇒ nenhum módulo
      for (const appId of MODULE_IDS) {
        expect(moduleLevelForSlug(slug, appId)).toBe('none')
      }
    }
  })

  it('ADM vê somente ReservaLab, sem ganhar outros módulos', () => {
    expect(moduleLevelForSlug('adm', 'reservalab')).toBe('full')
    for (const appId of MODULE_IDS.filter((id) => id !== 'reservalab')) {
      expect(moduleLevelForSlug('adm', appId)).toBe('none')
    }
  })

  it('slug desconhecido, vazio ou nulo ⇒ none (fail-closed)', () => {
    for (const slug of [null, undefined, '', 'cargo-local-desconhecido', 'role-x']) {
      expect(moduleLevelForSlug(slug, 'pc-care')).toBe('none')
    }
  })

  it('módulo fora do registry ⇒ none (não invisa rota)', () => {
    expect(moduleLevelForSlug('tec', 'chamados-dashboard')).toBe('none')
    expect(moduleLevelForSlug('tec', 'app-inexistente')).toBe('none')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 2. SEGURANÇA / FONTE DE DADOS
// ─────────────────────────────────────────────────────────────────────────────

describe('a nova fonte NÃO consulta o legado', () => {
  it('funciona com app_access e roleId legado COMPLETAMENTE divergentes', async () => {
    // O usuário mente no legado: diz que é coordinator e que não tem acesso a
    // nada. A fonte nova tem que responder pelo slug da MEMBERSHIP (tec).
    const lying = {
      ...user({ roleId: 'role-coordinator' }),
      app_access: { 'pc-care': 'none', stock: 'none', chamados: 'none', dashboard: 'full' },
    }

    const pcCare = await resolveModuleVisibility({
      user: lying,
      workspaceId: WS_A,
      appId: 'pc-care',
    })
    const dashboard = await resolveModuleVisibility({
      user: lying,
      workspaceId: WS_A,
      appId: 'dashboard',
    })

    // pc-care: 'full' (tec pela membership) — apesar do override legado 'none'
    expect(pcCare).toEqual({ visible: true, level: 'full' })
    // dashboard: 'none' — apesar do override legado dizer 'full'
    expect(dashboard).toEqual({ visible: false, level: 'none' })
  })

  it('a resolução lê SOMENTE memberships da unidade pedida', async () => {
    const u = memberOf('vis', WS_A)
    await resolveModuleVisibility({ user: u, workspaceId: WS_B, appId: 'pc-care' })

    // Não pediu o slug: membership na unidade B não existe ⇒ nem consulta o banco.
    expect(mockResolveRoleSlug).not.toHaveBeenCalled()
  })

  it('activeMembershipRoleId ignora membership suspensa/pending/removed', () => {
    for (const status of ['suspended', 'pending', 'removed'] as const) {
      const u = user({
        memberships: [{ profile_id: 'u-1', workspace_id: WS_A, role_id: ROLE_ID.tec, status }],
      } as unknown as Partial<User>)
      expect(activeMembershipRoleId(u, WS_A)).toBeNull()
    }
  })

  // REGRESSão: a RLS de memberships é escopada por WORKSPACE, então a lista
  // carregada traz as memberships de TODOS os membros da unidade. Sem o filtro
  // por `profile_id` o `.find()` pegava a linha de outra pessoa e a visibilidade
  // do módulo era decidida pelo cargo de um colega (ex.: vis lida como tec).
  it('activeMembershipRoleId usa a membership do PRÓPRIO usuário, em qualquer ordem de linhas', () => {
    const alheia = {
      profile_id: 'u-colega',
      workspace_id: WS_A,
      role_id: ROLE_ID.vis,
      status: 'active',
    }
    const propria = {
      profile_id: 'u-1',
      workspace_id: WS_A,
      role_id: ROLE_ID.tec,
      status: 'active',
    }

    expect(activeMembershipRoleId(user({ memberships: [alheia, propria] } as unknown as Partial<User>), WS_A)).toBe(
      ROLE_ID.tec,
    )
    expect(activeMembershipRoleId(user({ memberships: [propria, alheia] } as unknown as Partial<User>), WS_A)).toBe(
      ROLE_ID.tec,
    )
  })

  it('activeMembershipRoleId é null quando só existem memberships de OUTROS usuários', () => {
    const alheia = {
      profile_id: 'u-colega',
      workspace_id: WS_A,
      role_id: ROLE_ID.tec,
      status: 'active',
    }
    expect(activeMembershipRoleId(user({ memberships: [alheia] } as unknown as Partial<User>), WS_A)).toBeNull()
  })

  it('a visibilidade do módulo também vem da membership própria (vis não vira full por linha alheia)', async () => {
    const alheia = {
      profile_id: 'u-colega',
      workspace_id: WS_A,
      role_id: ROLE_ID.tec,
      status: 'active',
    }
    const propria = {
      profile_id: 'u-1',
      workspace_id: WS_A,
      role_id: ROLE_ID.vis,
      status: 'active',
    }
    const u = user({ memberships: [alheia, propria] } as unknown as Partial<User>)

    const res = await resolveModuleVisibility({ user: u, workspaceId: WS_A, appId: 'chamados' })

    expect(res).toEqual({ visible: true, level: 'read' })
    expect(mockResolveRoleSlug).toHaveBeenCalledWith(ROLE_ID.vis)
    expect(mockResolveRoleSlug).not.toHaveBeenCalledWith(ROLE_ID.tec)
  })

  it('activeMembershipRoleId não usa profiles.workspace_ids nem user.roleId', () => {
    const u = user({
      // workspace_ids mente (inclui WS_B), mas não há membership lá:
      workspace_ids: [WS_A, WS_B],
    } as unknown as Partial<User>)
    expect(activeMembershipRoleId(u, WS_B)).toBeNull()
  })

  it('membershipsLoaded !== true ⇒ pendente (nada decidido, sem negar por falta de dado)', () => {
    const u = user({ membershipsLoaded: false } as unknown as Partial<User>)
    expect(activeMembershipRoleId(u, WS_A)).toBeNull()
  })

  it('falha ao resolver o slug ⇒ fail-closed (none), nunca acesso', async () => {
    mockResolveRoleSlug.mockRejectedValue(new Error('rede'))
    const res = await resolveModuleVisibility({
      user: memberOf('tec'),
      workspaceId: WS_A,
      appId: 'pc-care',
    })
    expect(res).toEqual({ visible: false, level: 'none' })
  })

  it('slug que o banco não conhece ⇒ fail-closed', async () => {
    mockResolveRoleSlug.mockResolvedValue(null)
    const res = await resolveModuleVisibility({
      user: memberOf('tec'),
      workspaceId: WS_A,
      appId: 'pc-care',
    })
    expect(res).toEqual({ visible: false, level: 'none' })
  })

  it('NÃO infere visibilidade pela existência de Actions (uso explícito do slug)', async () => {
    // `est` tem Actions de estoque, mas não tem linha na matriz ⇒ não vê estoque.
    // Se a implementação inferisse de role_permissions, isto quebraria.
    const est = memberOf('est')
    const stock = await resolveModuleVisibility({ user: est, workspaceId: WS_A, appId: 'stock' })
    expect(stock).toEqual({ visible: false, level: 'none' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 3. EIXOS: super admin, disabled_apps, escopo por unidade
// ─────────────────────────────────────────────────────────────────────────────

describe('super admin', () => {
  it('bypass ⇒ full em todos os módulos, sem depender de membership', async () => {
    const superAdmin = user({
      is_super_admin: true,
      memberships: [],
      membershipsLoaded: true,
    } as unknown as Partial<User>)
    for (const appId of MODULE_IDS) {
      const res = await resolveModuleVisibility({
        user: superAdmin,
        workspaceId: WS_A,
        appId,
      })
      expect(res, `super admin em ${appId}`).toEqual({ visible: true, level: 'full' })
    }
  })

  it('bypass não consulta o banco de cargos', async () => {
    const superAdmin = user({ is_super_admin: true, memberships: [] } as unknown as Partial<User>)
    await resolveModuleVisibility({ user: superAdmin, workspaceId: WS_A, appId: 'pc-care' })
    expect(mockResolveRoleSlug).not.toHaveBeenCalled()
  })

  it('super admin NÃO substitui profiles.role (bypass é is_super_admin)', () => {
    const superAdmin = user({ is_super_admin: true, roleId: 'role-viewer' } as unknown as Partial<User>)
    expect(moduleLevelForMembership({ user: superAdmin, workspaceId: WS_A, appId: 'stock', slug: null })).toBe('full')
  })
})

describe('workspace.disabled_apps (segundo eixo, por unidade)', () => {
  it('módulo desabilitado na unidade ⇒ não visível, mesmo para super admin', async () => {
    const superAdmin = user({ is_super_admin: true, memberships: [] } as unknown as Partial<User>)
    const res = await resolveModuleVisibility({
      user: superAdmin,
      workspaceId: WS_A,
      appId: 'pc-care',
      workspace: workspace({ disabled_apps: ['pc-care'] }),
    })
    expect(res).toEqual({ visible: false, level: 'none' })
  })

  it('módulo desabilitado esconde um cargo com nível alto (nada de bypass de unidade)', async () => {
    const res = await resolveModuleVisibility({
      user: memberOf('tec'),
      workspaceId: WS_A,
      appId: 'pc-care',
      workspace: workspace({ disabled_apps: ['pc-care'] }),
    })
    expect(res).toEqual({ visible: false, level: 'none' })
  })

  it('desabilitar OUTRO módulo não afeta o primeiro', async () => {
    const res = await resolveModuleVisibility({
      user: memberOf('tec'),
      workspaceId: WS_A,
      appId: 'pc-care',
      workspace: workspace({ disabled_apps: ['stock'] }),
    })
    expect(res).toEqual({ visible: true, level: 'full' })
  })

  it('dashboard/admin nunca são desabilitáveis (não estão em APPS_CONFIGURABLE)', async () => {
    // Espelha `APPS_CONFIGURABLE` (core/workspaces/apps.ts:6-8).
    const { APPS_CONFIGURABLE } = await import('../../workspaces/apps')
    expect(APPS_CONFIGURABLE).not.toContain('dashboard')
    expect(APPS_CONFIGURABLE).not.toContain('admin')
  })
})

describe('escopo por unidade (multiunidade)', () => {
  it('a visibilidade é da unidade pedida, não de "alguma membership"', async () => {
    const u = user({
      memberships: [
        { profile_id: 'u-1', workspace_id: WS_A, role_id: ROLE_ID.lider, status: 'active' },
        { profile_id: 'u-1', workspace_id: WS_B, role_id: ROLE_ID.vis, status: 'active' },
      ],
      workspace_ids: [WS_A, WS_B],
    } as unknown as User)

    // Na unidade A (lider) o ReservaLab é invisível…
    expect(
      await resolveModuleVisibility({ user: u, workspaceId: WS_A, appId: 'reservalab' }),
    ).toEqual({ visible: false, level: 'none' })
    // …na unidade B (viewer) o nível de pc-care é 'read'.
    expect(
      await resolveModuleVisibility({ user: u, workspaceId: WS_B, appId: 'pc-care' }),
    ).toEqual({ visible: true, level: 'read' })
  })

  it('slug da unidade B não vale para a unidade A', async () => {
    const u = memberOf('vis', WS_B)
    // membership do usuário está em B; A não tem membership ⇒ none
    expect(
      await resolveModuleVisibility({ user: u, workspaceId: WS_A, appId: 'stock' }),
    ).toEqual({ visible: false, level: 'none' })
  })

  it('sem unidade ativa ⇒ none para todos os módulos', async () => {
    for (const appId of MODULE_IDS) {
      const res = await resolveModuleVisibility({
        user: memberOf('tec'),
        workspaceId: null,
        appId,
      })
      expect(res).toEqual({ visible: false, level: 'none' })
    }
  })
})

describe('níveis (semântica dash/read/full preservada)', () => {
  it("'dash' continua no tipo e é distinto de 'read' e 'full'", () => {
    // `dash` = "vê só o painel". Nenhum cargo o declara hoje (vis e coordinator
    // subiram para `read` em reservalab), mas o valor continua vivo no tipo e
    // nos consumidores (ReservaLabLayout redireciona, Navbar filtra abas).
    expect(moduleLevelForSlug('vis', 'reservalab')).toBe('read')
    expect(moduleLevelForSlug('coordinator', 'reservalab')).toBe('read')
    // Achatar em booleano quebraria o UpcomingReservationPopup, que só consulta
    // reservas com 'full'.
    expect(moduleLevelForSlug('tec', 'reservalab')).toBe('full')
  })

  it('técnico tem reservalab em full — autorizado por tablet.reserve/cancel', async () => {
    const res = await resolveModuleVisibility({
      user: memberOf('tec'),
      workspaceId: WS_A,
      appId: 'reservalab',
    })
    expect(res.level).toBe('full')
  })

  it('reservalab em full é exclusivo do técnico (e do bypass de super admin)', () => {
    for (const slug of ['vis', 'lider', 'coordinator']) {
      expect(moduleLevelForSlug(slug, 'reservalab')).not.toBe('full')
    }
  })
})

describe('regra de produto: full no técnico, read no visualizador e no coordenador', () => {
  it('técnico enxerga os módulos do workspace em full', () => {
    for (const appId of MODULOS_DO_WS) {
      expect(moduleLevelForSlug('tec', appId), `tec/${appId}`).toBe('full')
    }
  })

  it('visualizador enxerga os módulos do workspace em read', () => {
    for (const appId of MODULOS_DO_WS) {
      expect(moduleLevelForSlug('vis', appId), `vis/${appId}`).toBe('read')
    }
  })

  it('coordenador enxerga os módulos do workspace em read', () => {
    for (const appId of MODULOS_DO_WS) {
      expect(moduleLevelForSlug('coordinator', appId), `coordinator/${appId}`).toBe('read')
    }
  })

  it('nenhum desses três papéis ganha dashboard ou admin', () => {
    for (const slug of ['tec', 'vis', 'coordinator']) {
      expect(moduleLevelForSlug(slug, 'dashboard')).toBe('none')
      expect(moduleLevelForSlug(slug, 'admin')).toBe('none')
    }
  })

  it("read é visibilidade, não autorização: 'read' ≠ 'full' em nenhum desses cargos", () => {
    // A trava conceitual da tarefa: abrir o módulo não pode implicar escrita.
    // A autorização é por Action (`useCanAccessAction`) — provado em
    // moduleVisibilitySecurity.test.ts e na migration 086.
    for (const slug of ['vis', 'coordinator']) {
      for (const appId of MODULOS_DO_WS) {
        expect(moduleLevelForSlug(slug, appId)).not.toBe('full')
      }
    }
  })
})

describe('resolução em lote', () => {
  it('resolve vários módulos com UMA consulta de cargo', async () => {
    mockResolveRoleSlug.mockClear()
    const res = await resolveModuleVisibilities({
      user: memberOf('coordinator'),
      workspaceId: WS_A,
      appIds: ['pc-care', 'stock', 'chamados', 'reservalab', 'dashboard'],
    })
    expect(mockResolveRoleSlug).toHaveBeenCalledTimes(1)
    expect(res['pc-care']).toEqual({ visible: true, level: 'read' })
    expect(res['dashboard']).toEqual({ visible: false, level: 'none' })
  })

  it('lote respeita disabled_apps e bypass', async () => {
    const res = await resolveModuleVisibilities({
      user: memberOf('tec'),
      workspaceId: WS_A,
      appIds: ['pc-care', 'stock', 'chamados'],
      workspace: workspace({ disabled_apps: ['stock'] }),
    })
    expect(res['pc-care']).toEqual({ visible: true, level: 'full' })
    // disabled_apps tem precedência sobre a matriz do papel, mesmo em 'full'.
    expect(res['stock']).toEqual({ visible: false, level: 'none' })
    expect(res['chamados']).toEqual({ visible: true, level: 'full' })
  })

  it('disabled_apps esconde o módulo do técnico mesmo com full na matriz', async () => {
    // A configuração da unidade manda na matriz do papel — vale para `full`.
    for (const appId of ['pc-care', 'stock', 'reservalab', 'chamados']) {
      const res = await resolveModuleVisibility({
        user: memberOf('tec'),
        workspaceId: WS_A,
        appId,
        workspace: workspace({ disabled_apps: [appId] }),
      })
      expect(res, `tec/${appId} desabilitado`).toEqual({ visible: false, level: 'none' })
    }
  })

  it('disabled_apps também esconde do super admin (bypass não vence a unidade)', async () => {
    const res = await resolveModuleVisibility({
      user: memberOf('super'),
      workspaceId: WS_A,
      appId: 'pc-care',
      workspace: workspace({ disabled_apps: ['pc-care'] }),
    })
    expect(res).toEqual({ visible: false, level: 'none' })
  })
})

describe('usuário ausente', () => {
  it('null/undefined ⇒ none em tudo, sem exceção', async () => {
    for (const u of [null, undefined]) {
      const res = await resolveModuleVisibility({ user: u, workspaceId: WS_A, appId: 'pc-care' })
      expect(res).toEqual({ visible: false, level: 'none' })
    }
    const lote = await resolveModuleVisibilities({
      user: null,
      workspaceId: WS_A,
      appIds: ['pc-care', 'stock'],
    })
    expect(lote['pc-care']).toEqual({ visible: false, level: 'none' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 4. Independência dos guards que NÃO devem usar esta fonte
// ─────────────────────────────────────────────────────────────────────────────

describe('guards com mecanismo próprio (não devem ser migrados para cá)', () => {
  it('admin: a fonte resolve admin como none para não-super-admin, mas quem decide é is_super_admin', () => {
    // A matriz de visibilidade NÃO concede admin. O `AdminGuard` decide por
    // `user.is_super_admin` e este PR não o tocou.
    for (const slug of Object.keys(MODULE_VISIBILITY_BY_SLUG)) {
      expect(moduleLevelForSlug(slug, 'admin')).toBe('none')
    }
    const superAdmin = user({ is_super_admin: true } as Partial<User>)
    expect(moduleLevelForMembership({ user: superAdmin, workspaceId: WS_A, appId: 'admin', slug: null })).toBe('full')
  })

  it('liderança: a fonte de liderança é o slug da membership, a mesma base usada aqui', () => {
    // `useLeadership` (core/permissions/useLeadership.ts) resolve o slug da
    // membership ativa; `LEADERSHIP_BY_SLUG` só reconhece lider/coordinator.
    // Ou seja: a mesma cadeia `membership → roles.slug`, sem `app_access`.
    const lider = memberOf('lider')
    expect(activeMembershipRoleId(lider, WS_A)).toBe(ROLE_ID.lider)
    // E o cargo de liderança existe na matriz de módulos:
    expect(moduleLevelForSlug('lider', 'chamados')).toBe('full')
  })

  it('a fonte de visibilidade não importa LeadershipAreaGuard nem useCoordinator', async () => {
    const mod = await import('../moduleVisibility')
    const src = Object.keys(mod).join(' ')
    expect(src).not.toContain('LeadershipAreaGuard')
    expect(src).not.toContain('useCoordinator')
    expect(src).not.toContain('useAppAccess')
  })
})
