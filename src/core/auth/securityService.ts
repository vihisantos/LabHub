import { defaultDb } from '../../lib/supabase'

export const PASSWORD_CHANGE_REQUIRED_KEY = 'must_change_password'
export const PASSWORD_CHANGE_STATUS_EVENT = 'labhub:password-change-status'

export interface PasskeyItem {
  id: string
  friendlyName: string
  createdAt: string
  lastUsedAt?: string
}

function requireDb() {
  if (!defaultDb) throw new Error('Supabase não configurado. Verifique as variáveis de ambiente.')
}

/** Navegador suporta WebAuthn (Passkeys)? */
export function browserSupportsPasskey(): boolean {
  return typeof window !== 'undefined' && !!window.PublicKeyCredential
}

export const securityService = {
  /** Flag opcional gravada em user_metadata pelo fluxo administrativo de provisionamento. */
  getPasswordChangeRequired: async (): Promise<boolean> => {
    requireDb()
    const { data, error } = await defaultDb!.auth.getUser()
    if (error || !data.user) return false
    return data.user.user_metadata?.[PASSWORD_CHANGE_REQUIRED_KEY] === true
  },

  /** Revalida a senha atual, atualiza a credencial e só então limpa o aviso persistente. */
  changePassword: async (currentPassword: string, newPassword: string): Promise<void> => {
    requireDb()
    const { data: userData, error: userError } = await defaultDb!.auth.getUser()
    const user = userData.user
    if (userError || !user?.email) throw new Error('Não foi possível validar sua sessão. Entre novamente.')

    const { data: reauthData, error: reauthError } = await defaultDb!.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    })
    if (reauthError || !reauthData.user) throw new Error('A senha atual está incorreta.')

    const { error: passwordError } = await defaultDb!.auth.updateUser({ password: newPassword })
    if (passwordError) throw passwordError

    const { error: metadataError } = await defaultDb!.auth.updateUser({
      data: { ...reauthData.user.user_metadata, [PASSWORD_CHANGE_REQUIRED_KEY]: false },
    })
    if (metadataError) {
      window.dispatchEvent(new CustomEvent(PASSWORD_CHANGE_STATUS_EVENT, { detail: { required: true } }))
      throw new Error('A senha foi alterada, mas não foi possível atualizar o aviso da conta. Recarregue e tente novamente.')
    }
    window.dispatchEvent(new CustomEvent(PASSWORD_CHANGE_STATUS_EVENT, { detail: { required: false } }))
  },
  // ─── Passkeys (login sem senha) ────────────────────────────────────────────

  /** Login completo com passkey (cerimônia WebAuthn inteira feita pelo cliente). */
  signInWithPasskey: async (): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.signInWithPasskey()
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  },

  /** Cadastra uma passkey para o usuário autenticado. */
  registerPasskey: async (): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.registerPasskey()
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  },

  listPasskeys: async (): Promise<PasskeyItem[]> => {
    requireDb()
    const { data, error } = await defaultDb!.auth.passkey.list()
    if (error || !data) return []
    return data.map((p) => ({
      id: p.id,
      friendlyName: p.friendly_name || 'Passkey',
      createdAt: p.created_at,
      lastUsedAt: p.last_used_at,
    }))
  },

  renamePasskey: async (id: string, friendlyName: string): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.passkey.update({ passkeyId: id, friendlyName })
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  },

  deletePasskey: async (id: string): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.passkey.delete({ passkeyId: id })
    if (error) return { ok: false, error: error.message }
    return { ok: true }
  },
}
