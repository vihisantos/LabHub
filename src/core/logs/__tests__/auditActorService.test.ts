import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defaultDb } from '../../../lib/supabase'
import { resolveAuditActor } from '../auditActorService'

const authMocks = vi.hoisted(() => ({
  currentUser: { id: 'u-1' } as { id: string } | null,
  authListener: null as null | ((user: { id: string } | null) => void),
  supabaseListener: null as null | ((event: string) => void),
}))

const mockDefaultDb = defaultDb as unknown as {
  from: ReturnType<typeof vi.fn>
}

vi.mock('../../../lib/supabase', () => ({
  defaultDb: {
    from: vi.fn(),
    auth: {
      onAuthStateChange: vi.fn((callback: (event: string) => void) => {
        authMocks.supabaseListener = callback
        return { data: { subscription: { unsubscribe: vi.fn() } } }
      }),
    },
  },
}))

vi.mock('../../../core/auth/service', () => ({
  authService: {
    getCurrentUser: () => authMocks.currentUser,
    onAuthChange: (callback: (user: { id: string } | null) => void) => {
      authMocks.authListener = callback
      return vi.fn()
    },
  },
}))

function mockProfiles(result: { data: unknown[] | null; error: unknown }) {
  const eq = vi.fn(async () => result)
  const chain: any = { select: vi.fn(() => chain), eq }
  mockDefaultDb.from.mockReturnValue(chain)
  return eq
}

function changeSession(user: { id: string } | null) {
  authMocks.currentUser = user
  authMocks.supabaseListener?.(user ? 'SIGNED_IN' : 'SIGNED_OUT')
  authMocks.authListener?.(user)
}

describe('resolveAuditActor (@username → profiles.id)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authMocks.currentUser = { id: 'u-1' }
    authMocks.supabaseListener?.('SIGNED_IN')
    authMocks.authListener?.(authMocks.currentUser)
  })

  it('usa a regra canônica de login e devolve o actor_id gravado na auditoria', async () => {
    const eq = mockProfiles({
      data: [{ id: 'u-1', name: 'João Silva', email: 'joao@labhub.com' }],
      error: null,
    })
    const actor = await resolveAuditActor('Joao!')
    expect(mockDefaultDb.from).toHaveBeenCalledWith('profiles')
    expect(mockDefaultDb.from).not.toHaveBeenCalledWith('app_audit_logs')
    expect(eq).toHaveBeenCalledWith('email', 'joao@labhub.com')
    expect(actor).toEqual({ username: 'joao', actorId: 'u-1', label: 'João Silva' })
  })

  it('isola o cache entre usuários mesmo quando pesquisam o mesmo username', async () => {
    mockProfiles({ data: [{ id: 'actor-u1', name: 'João', email: 'joao@labhub.com' }], error: null })
    expect((await resolveAuditActor('joao'))?.actorId).toBe('actor-u1')

    changeSession({ id: 'u-2' })
    mockProfiles({ data: [{ id: 'actor-u2', name: 'João', email: 'joao@labhub.com' }], error: null })
    expect((await resolveAuditActor('joao'))?.actorId).toBe('actor-u2')
    expect(mockDefaultDb.from).toHaveBeenCalledTimes(2)
  })

  it('descarta resolução pendente quando a sessão muda', async () => {
    let finishQuery!: (value: { data: unknown[]; error: null }) => void
    const pendingResult = new Promise<{ data: unknown[]; error: null }>((resolve) => {
      finishQuery = resolve
    })
    const eq = vi.fn(() => pendingResult)
    const chain: any = { select: vi.fn(() => chain), eq }
    mockDefaultDb.from.mockReturnValue(chain)

    const staleResolution = resolveAuditActor('joao')
    changeSession({ id: 'u-2' })
    finishQuery({ data: [{ id: 'stale-actor', name: 'João' }], error: null })

    expect(await staleResolution).toBeNull()
    mockProfiles({ data: [{ id: 'fresh-actor', name: 'João' }], error: null })
    expect((await resolveAuditActor('joao'))?.actorId).toBe('fresh-actor')
  })

  it('não resolve sem usuário autenticado', async () => {
    changeSession(null)
    expect(await resolveAuditActor('joao')).toBeNull()
    expect(mockDefaultDb.from).not.toHaveBeenCalled()
  })

  it('fail-closed: perfil ausente ou ambíguo não expõe ator', async () => {
    mockProfiles({ data: [], error: null })
    expect(await resolveAuditActor('ninguém')).toBeNull()
    mockProfiles({
      data: [{ id: 'u-1', name: 'João A' }, { id: 'u-2', name: 'João B' }],
      error: null,
    })
    expect(await resolveAuditActor('joao-ambiguous')).toBeNull()
  })

  it('fail-closed em erro de schema/RLS e em username inválido', async () => {
    mockProfiles({ data: null, error: { code: 'PGRST301' } })
    expect(await resolveAuditActor('joao-schema')).toBeNull()
    expect(await resolveAuditActor('   ')).toBeNull()
  })

  it('erro real é propagado para o hook tratar como falha de resolução', async () => {
    mockProfiles({ data: null, error: { code: '23505', message: 'conflict' } })
    await expect(resolveAuditActor('joao-error')).rejects.toThrow()
  })
})
