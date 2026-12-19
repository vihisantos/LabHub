import { createClient } from 'npm:@supabase/supabase-js@2.118.0'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function isStrongPassword(password: string): boolean {
  return password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) &&
    /[0-9]/.test(password) && /[^A-Za-z0-9]/.test(password)
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return jsonResponse(405, { error: 'Método não permitido.' })

  const authorization = req.headers.get('Authorization')
  if (!authorization?.startsWith('Bearer ')) return jsonResponse(401, { error: 'Sessão inválida. Entre novamente.' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse(500, { error: 'Serviço de segurança não configurado.' })
  }

  let body: { currentPassword?: unknown; newPassword?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonResponse(400, { error: 'Solicitação inválida.' })
  }
  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : ''
  if (!currentPassword || !newPassword) return jsonResponse(400, { error: 'Preencha a senha atual e a nova senha.' })
  if (currentPassword === newPassword) return jsonResponse(400, { error: 'Escolha uma senha diferente da atual.' })
  if (!isStrongPassword(newPassword)) {
    return jsonResponse(400, { error: 'Use ao menos 8 caracteres, com maiúscula, minúscula, número e caractere especial.' })
  }

  const authClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  const token = authorization.slice('Bearer '.length)
  const { data: userData, error: userError } = await authClient.auth.getUser(token)
  const user = userData.user
  if (userError || !user?.email) return jsonResponse(401, { error: 'Sessão expirada. Entre novamente.' })

  // Reautentica a senha atual antes de permitir qualquer alteração administrativa.
  const { data: reauthData, error: reauthError } = await authClient.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  })
  if (reauthError) {
    if (reauthError.status === 429) return jsonResponse(429, { error: 'Muitas tentativas. Aguarde um pouco antes de tentar novamente.' })
    return jsonResponse(400, { error: 'A senha atual está incorreta.' })
  }
  if (reauthData.user?.id !== user.id || !reauthData.session) {
    return jsonResponse(401, { error: 'Não foi possível revalidar sua conta. Entre novamente.' })
  }

  const { error: updateError } = await authClient.auth.updateUser({ password: newPassword })
  if (updateError) {
    // Preserve Supabase Auth's policy feedback (e.g. minimum length) so the UI can explain the real rejection.
    return jsonResponse(400, { error: updateError.message || 'Não foi possível atualizar a senha. Verifique os requisitos e tente novamente.' })
  }

  const { error: metadataError } = await adminClient.auth.admin.updateUserById(user.id, {
    app_metadata: { ...user.app_metadata, must_change_password: false },
  })
  if (metadataError) return jsonResponse(500, { error: 'A senha foi alterada, mas não foi possível atualizar o aviso. Entre em contato com o suporte.' })

  return jsonResponse(200, { ok: true, session: { access_token: reauthData.session.access_token, refresh_token: reauthData.session.refresh_token } })
})
