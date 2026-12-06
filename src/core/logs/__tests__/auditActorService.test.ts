import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defaultDb } from '../../../lib/supabase'
import { resolveAuditActor } from '../auditActorService'

const mockDefaultDb = defaultDb as unknown as {
  from: ReturnType<typeof vi.fn>
}

vi.mock('../../../lib/supabase', () => ({
  defaultDb: { from: vi.fn() },
}))

function mockProfiles(result: { data: unknown[] | null; error: unknown }) {
  const eq = vi.fn(async () => result)
  const chain: any = { select: vi.fn(() => chain), eq }
  mockDefaultDb.from.mockReturnValue(chain)
  return eq
}

describe('resolveAuditActor (@username → profiles.id)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

  it('fail-closed: perfil ausente ou ambíguo não expõe ator', async () => {
    mockProfiles({ data: [], error: null })
    expect(await resolveAuditActor('ninguém')).toBeNull()

    mockProfiles({
      data: [
        { id: 'u-1', name: 'João A' },
        { id: 'u-2', name: 'João B' },
      ],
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
