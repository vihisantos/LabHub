import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockSupabaseState = vi.hoisted(() => ({
  defaultDb: {
    auth: {
      getUser: vi.fn(),
      setSession: vi.fn(),
      signInWithPasskey: vi.fn(),
      registerPasskey: vi.fn(),
      passkey: {
        list: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
      },
    },
    functions: { invoke: vi.fn() },
  },
}))

vi.mock('../../../lib/supabase', () => ({
  get defaultDb() {
    return mockSupabaseState.defaultDb
  },
}))

async function loadService() {
  vi.resetModules()
  const mod = await import('../securityService')
  return mod
}

beforeEach(() => {
  vi.clearAllMocks()
  mockSupabaseState.defaultDb.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1', app_metadata: {} } }, error: null })
  mockSupabaseState.defaultDb.functions.invoke.mockResolvedValue({ data: { ok: true, session: { access_token: 'access', refresh_token: 'refresh' } }, error: null })
  mockSupabaseState.defaultDb.auth.setSession.mockResolvedValue({ data: { session: {} }, error: null })
})


describe('securityService — troca de senha', () => {
  it('lê a pendência em app_metadata, não em user_metadata', async () => {
    mockSupabaseState.defaultDb.auth.getUser.mockResolvedValue({
      data: { user: { id: 'u1', app_metadata: { must_change_password: true }, user_metadata: { must_change_password: false } } }, error: null,
    })
    const { securityService } = await loadService()
    await expect(securityService.getPasswordChangeRequired()).resolves.toBe(true)
  })

  it('chama a Edge Function e atualiza a sessão após sucesso', async () => {
    const { securityService } = await loadService()
    await securityService.changePassword('SenhaAtual123!', 'NovaSenha123!ABC')
    expect(mockSupabaseState.defaultDb.functions.invoke).toHaveBeenCalledWith('change-password', {
      body: { currentPassword: 'SenhaAtual123!', newPassword: 'NovaSenha123!ABC' },
    })
    expect(mockSupabaseState.defaultDb.auth.setSession).toHaveBeenCalledWith({ access_token: 'access', refresh_token: 'refresh' })
    expect(mockSupabaseState.defaultDb.auth.getUser).toHaveBeenCalled()
  })

  it('não atualiza a sessão se a Edge Function falhar', async () => {
    mockSupabaseState.defaultDb.functions.invoke.mockResolvedValue({ data: null, error: { message: 'Senha atual incorreta.' } })
    const { securityService } = await loadService()
    await expect(securityService.changePassword('errada', 'NovaSenha123!ABC')).rejects.toThrow('Senha atual incorreta.')
    expect(mockSupabaseState.defaultDb.auth.setSession).not.toHaveBeenCalled()
  })
})

describe('securityService — passkeys', () => {
  it('signInWithPasskey retorna ok true quando não há erro', async () => {
    mockSupabaseState.defaultDb.auth.signInWithPasskey.mockResolvedValue({ data: {}, error: null })
    const { securityService } = await loadService()
    const res = await securityService.signInWithPasskey()
    expect(res.ok).toBe(true)
    expect(res.error).toBeUndefined()
  })

  it('traduz quando Passkeys estão desabilitadas no Supabase', async () => {
    mockSupabaseState.defaultDb.auth.signInWithPasskey.mockResolvedValue({ data: {}, error: { code: 'passkey_disabled', message: 'disabled' } })
    const { securityService } = await loadService()
    const res = await securityService.signInWithPasskey()
    expect(res.error).toContain('Authentication > Passkeys')
  })

  it('signInWithPasskey retorna erro quando o Supabase falha', async () => {
    mockSupabaseState.defaultDb.auth.signInWithPasskey.mockResolvedValue({
      data: {},
      error: { message: 'Cancelado pelo usuário' },
    })
    const { securityService } = await loadService()
    const res = await securityService.signInWithPasskey()
    expect(res.ok).toBe(false)
    expect(res.error).toBe('Cancelado pelo usuário')
  })

  it('registerPasskey chama a API e reporta sucesso', async () => {
    mockSupabaseState.defaultDb.auth.registerPasskey.mockResolvedValue({ data: {}, error: null })
    const { securityService } = await loadService()
    const res = await securityService.registerPasskey()
    expect(res.ok).toBe(true)
  })

  it('listPasskeys mapeia os campos do Supabase', async () => {
    mockSupabaseState.defaultDb.auth.passkey.list.mockResolvedValue({
      data: [
        { id: 'pk-1', friendly_name: 'iPhone', created_at: '2026-01-01T00:00:00Z', last_used_at: '2026-06-01T00:00:00Z' },
        { id: 'pk-2', created_at: '2026-02-01T00:00:00Z' },
      ],
      error: null,
    })
    const { securityService } = await loadService()
    const list = await securityService.listPasskeys()
    expect(list).toHaveLength(2)
    expect(list[0]).toEqual({
      id: 'pk-1',
      friendlyName: 'iPhone',
      createdAt: '2026-01-01T00:00:00Z',
      lastUsedAt: '2026-06-01T00:00:00Z',
    })
    expect(list[1].friendlyName).toBe('Passkey')
  })

  it('não confunde falha de consulta com lista vazia', async () => {
    mockSupabaseState.defaultDb.auth.passkey.list.mockResolvedValue({ data: null, error: { code: 'passkey_disabled', message: 'passkey_disabled' } })
    const { securityService } = await loadService()
    await expect(securityService.listPasskeys()).rejects.toThrow('Authentication > Passkeys')
  })

  it('renamePasskey envia passkeyId e friendlyName', async () => {
    mockSupabaseState.defaultDb.auth.passkey.update.mockResolvedValue({ data: {}, error: null })
    const { securityService } = await loadService()
    const res = await securityService.renamePasskey('pk-1', 'Notebook')
    expect(res.ok).toBe(true)
    expect(mockSupabaseState.defaultDb.auth.passkey.update).toHaveBeenCalledWith({
      passkeyId: 'pk-1',
      friendlyName: 'Notebook',
    })
  })

  it('deletePasskey chama a API com o id', async () => {
    mockSupabaseState.defaultDb.auth.passkey.delete.mockResolvedValue({ data: null, error: null })
    const { securityService } = await loadService()
    const res = await securityService.deletePasskey('pk-1')
    expect(res.ok).toBe(true)
    expect(mockSupabaseState.defaultDb.auth.passkey.delete).toHaveBeenCalledWith({ passkeyId: 'pk-1' })
  })
})

describe('browserSupportsPasskey', () => {
  it('retorna true quando PublicKeyCredential existe', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: class {} })
    const { browserSupportsPasskey } = await loadService()
    expect(browserSupportsPasskey()).toBe(true)
  })

  it('retorna false fora de contexto seguro', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false })
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: class {} })
    const { browserSupportsPasskey } = await loadService()
    expect(browserSupportsPasskey()).toBe(false)
  })

  it('retorna false quando PublicKeyCredential não existe', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    delete (window as unknown as { PublicKeyCredential?: unknown }).PublicKeyCredential
    const { browserSupportsPasskey } = await loadService()
    expect(browserSupportsPasskey()).toBe(false)
  })
})
