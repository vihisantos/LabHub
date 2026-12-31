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

function describePasskeyError(error: { message?: string; code?: string }): string {
  const code = error.code || ''
  const message = error.message || ''
  if (code === 'passkey_disabled' || message.includes('passkey_disabled')) return 'Passkeys não estão habilitadas no projeto Supabase. Ative em Authentication > Passkeys.'
  if (code === 'webauthn_credential_not_found' || message.includes('webauthn_credential_not_found')) return 'Esta conta não tem uma Passkey cadastrada neste projeto Supabase. Cadastre novamente em Perfil > Segurança.'
  if (message.includes('SecurityError')) return 'O domínio do LabHub não está autorizado na configuração WebAuthn do Supabase.'
  if (message.includes('NotAllowedError')) return 'A autenticação foi cancelada ou nenhuma Passkey compatível foi encontrada.'
  return message || 'Não foi possível concluir a operação com Passkey.'
}

/** WebAuthn exige contexto seguro (HTTPS ou loopback) e a API de credenciais. */
export function browserSupportsPasskey(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === true &&
    typeof window.PublicKeyCredential !== 'undefined'
}

export const securityService = {
  /** O sinalizador fica em app_metadata, que só um servidor confiável pode alterar. */
  getPasswordChangeRequired: async (): Promise<boolean> => {
    requireDb()
    const { data, error } = await defaultDb!.auth.getUser()
    if (error || !data.user) return false
    return data.user.app_metadata?.[PASSWORD_CHANGE_REQUIRED_KEY] === true
  },

  /** A Edge Function reautentica e altera senha + sinalizador no lado servidor. */
  changePassword: async (currentPassword: string, newPassword: string): Promise<void> => {
    requireDb()
    const { data, error } = await defaultDb!.functions.invoke<{ session?: { access_token: string; refresh_token: string } }>('change-password', {
      body: { currentPassword, newPassword },
    })
    if (error) {
      let message = error.message || 'Não foi possível alterar a senha.'
      const context = (error as { context?: unknown }).context
      if (context instanceof Response) {
        try {
          const payload = await context.clone().json() as { error?: string }
          if (payload.error) message = payload.error
        } catch { /* mantém a mensagem do SDK */ }
      }
      throw new Error(message)
    }
    if (!data?.session?.access_token || !data.session.refresh_token) {
      throw new Error('Senha alterada, mas não foi possível renovar sua sessão. Entre novamente.')
    }
    const { error: sessionError } = await defaultDb!.auth.setSession(data.session)
    if (sessionError) throw new Error('Senha alterada, mas não foi possível renovar sua sessão. Entre novamente.')
    const { data: userData, error: userError } = await defaultDb!.auth.getUser()
    if (userError || userData.user?.app_metadata?.[PASSWORD_CHANGE_REQUIRED_KEY] === true) {
      throw new Error('A senha foi alterada, mas não foi possível confirmar a atualização do aviso. Recarregue o app.')
    }
    window.dispatchEvent(new CustomEvent(PASSWORD_CHANGE_STATUS_EVENT, { detail: { required: false } }))
  },

  // ─── Passkeys (login sem senha) ────────────────────────────────────────────
  signInWithPasskey: async (): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.signInWithPasskey()
    if (error) return { ok: false, error: describePasskeyError(error) }
    return { ok: true }
  },

  registerPasskey: async (): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.registerPasskey()
    if (error) return { ok: false, error: describePasskeyError(error) }
    return { ok: true }
  },

  listPasskeys: async (): Promise<PasskeyItem[]> => {
    requireDb()
    const { data, error } = await defaultDb!.auth.passkey.list()
    if (error) throw new Error(describePasskeyError(error))
    if (!data) return []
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
    if (error) return { ok: false, error: describePasskeyError(error) }
    return { ok: true }
  },

  deletePasskey: async (id: string): Promise<{ ok: boolean; error?: string }> => {
    requireDb()
    const { error } = await defaultDb!.auth.passkey.delete({ passkeyId: id })
    if (error) return { ok: false, error: describePasskeyError(error) }
    return { ok: true }
  },
}
