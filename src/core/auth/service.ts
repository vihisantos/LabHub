import { defaultDb } from '../../lib/supabase'
import type { User, AuthCredentials, SignUpData } from './types'
import { themeStore } from '../theme/store'
import { effectiveAccent, effectiveTheme } from '../theme/seasonal'
import { seasonalThemeService } from '../theme/seasonalThemeService'
import { resolveRoleId } from '../permissions/types'
import { membershipService, areMembershipsEqual } from '../memberships/service'

let currentUser: User | null = null
let authListeners: Array<(user: User | null) => void> = []
let initialized = false
// Deduplicação de carregamentos de perfil em andamento, por identidade.
// Evita consultas concorrentes a public.profiles quando INITIAL_SESSION e
// getSession() (ou outros eventos) disparam ao mesmo tempo para o mesmo usuário.
const inFlightProfiles = new Map<string, Promise<User | null>>()
// Contador monotônico para descartar respostas de carregamentos antigos
// quando uma sessão mais recente já foi iniciada.
let authLoadSeq = 0
// Número de tentativas signIn ainda não concluídas. Um contador, em vez de
// booleano, evita que uma tentativa antiga deixe de limpar a flag após logout
// ou apague a flag de uma tentativa concorrente mais recente.
let signInInFlightCount = 0
// Identificador monotônico da tentativa de signIn atual
let currentSignInId = 0
// Contador global para gerar IDs únicos de tentativas
let signInIdCounter = 0

/** Coluna Supabase `role` (string legada ou id) → campo TS `roleId` (id estável). */
function fromDbUser<T extends Record<string, unknown>>(
  row: T,
): Omit<T, 'role' | 'seasonal_theme_preference' | 'seasonal_theme_preference_v2'> & {
  seasonal_theme_preference: unknown
  roleId: string
} {
  const { role, seasonal_theme_preference_v2, seasonal_theme_preference, ...rest } = row as T & {
    seasonal_theme_preference_v2?: unknown
    seasonal_theme_preference?: unknown
  }
  return {
    ...rest,
    // A coluna v2 (migration 131) é a fonte atual; a legada só entra como
    // fallback para linhas anteriores ao backfill.
    // A presença da coluna v2 indica que ela é a fonte de verdade, inclusive quando
    // seu valor é NULL (remoção explícita da preferência). Só usa a coluna legada
    // quando a resposta veio de um schema anterior que ainda não possui a v2.
    seasonal_theme_preference: Object.prototype.hasOwnProperty.call(row, 'seasonal_theme_preference_v2')
      ? seasonal_theme_preference_v2 ?? null
      : seasonal_theme_preference ?? null,
    roleId: resolveRoleId(typeof role === 'string' ? role : undefined),
  }
}

/** Campo TS `roleId` → payload do Supabase (`role`). */
function toDbUser(data: Record<string, unknown>): Record<string, unknown> {
  const { roleId, seasonal_theme_preference, ...rest } = data
  return {
    ...rest,
    ...(roleId !== undefined ? { role: roleId } : {}),
    ...(seasonal_theme_preference !== undefined
      ? { seasonal_theme_preference_v2: seasonal_theme_preference }
      : {}),
  }
}

export function applyUserPreferences(user: User) {
  // A preferência permanente continua no perfil; o evento global é apenas visual.
  const seasonal = seasonalThemeService.getState()
  const personalSeasonal = user.is_super_admin ? user.seasonal_theme_preference ?? null : null
  const theme = seasonal.loaded
    ? seasonal.activeTheme === 'anono'
      ? user.theme_variant
      : seasonal.activeTheme ?? personalSeasonal ?? user.theme_variant
    : personalSeasonal ?? effectiveTheme(user.theme_variant)
  themeStore.hydrate(theme, user.accent)
}

function notifyListeners() {
  for (const listener of authListeners) {
    listener(currentUser)
  }
}

/** Compara dois usuários pelo conteúdo. Evita notificar listeners com um objeto
 * novo a cada evento do Supabase (INITIAL_SESSION, TOKEN_REFRESHED...), o que
 * fazia o WorkspaceProvider recarregar e reabrir o gate de seleção no meio da
 * sessão. */
function sameUser(a: User | null, b: User | null): boolean {
  if (!a || !b) return a === b
  return JSON.stringify(a) === JSON.stringify(b)
}

function requireDb() {
  if (!defaultDb) throw new Error('Supabase não configurado. Verifique as variáveis de ambiente.')
}

/**
 * Carrega perfil + memberships em paralelo e monta o `User` com o estado de
 * carregamento EXPLÍCITO de memberships (design 9.2, §3.3): memberships só é
 * publicado quando as duas queries concluírem; falha em memberships ⇒
 * `membershipsLoaded=false` (nunca `[]` por falha, nunca fallback de workspace_ids).
 */
async function loadUser(userId: string): Promise<User | null> {
  if (!defaultDb) return null

  // `getByUser(userId)` filtra `profile_id = userId`. `getMine()` NÃO serve
  // aqui: a RLS `memberships_select` é escopada por WORKSPACE, então ela
  // devolve também as memberships dos OUTROS membros daquelas unidades — o que
  // fazia um técnico ser resolvido pela role de outra pessoa (ex.: `vis`) e
  // perder Actions como `ticket.claim`.
  const [profileRes, ownMemberships] = await Promise.all([
    defaultDb.from('profiles').select('*').eq('id', userId).maybeSingle(),
    membershipService.getByUser(userId).catch(() => null),
  ])

  const { data, error } = profileRes as {
    data: Record<string, unknown> | null
    error: { message?: string } | null
  }
  if (error || !data) return null

  const user = fromDbUser(data) as unknown as User
  if (ownMemberships !== null) {
    user.memberships = ownMemberships
    user.membershipsLoaded = true
  } else {
    user.membershipsLoaded = false
  }
  return user
}

/**
 * Carrega o perfil reutilizando uma Promise em andamento para a mesma
 * identidade, evitando consultas concorrentes a public.profiles.
 * A Promise é removida do mapa ao concluir (sucesso ou erro), de modo que
 * falhas não bloqueiam carregamentos futuros.
 */
async function fetchUserProfileCached(userId: string): Promise<User | null> {
  const existing = inFlightProfiles.get(userId)
  if (existing) return existing
  const promise = loadUser(userId).finally(() => {
    // Só remove a entrada se ela ainda for ESTA Promise; uma carga mais
    // recente (nova identidade/sessão) não pode ser apagada por uma antiga.
    if (inFlightProfiles.get(userId) === promise) {
      inFlightProfiles.delete(userId)
    }
  })
  inFlightProfiles.set(userId, promise)
  return promise
}

export const authService = {
  init: async (): Promise<User | null> => {
    if (!defaultDb) return null
    if (initialized) return currentUser
    initialized = true

    // 1. Set up auth state listener FIRST (before getSession)
    defaultDb.auth.onAuthStateChange(async (event, session) => {
      console.log('[Auth] State change:', event)
      // Durante signIn(), o próprio signIn() notifica ao final — ignorar aqui
      // evita notificar o mesmo usuário duas vezes (callback + signIn).
      if (signInInFlightCount > 0) return
      // TOKEN_REFRESHED apenas renova tokens; não altera o perfil. Evita uma
      // consulta redundante a public.profiles a cada renovação automática.
      if (event === 'TOKEN_REFRESHED') return
      // INITIAL_SESSION pode disparar depois que getSession() já carregou o
      // perfil; não recarregar nesse caso.
      if (event === 'INITIAL_SESSION' && currentUser?.id === session?.user?.id) return
      const seq = ++authLoadSeq
      if (session?.user) {
        const profile = await fetchUserProfileCached(session.user.id)
        // Descarta resposta de um carregamento antigo (sessão trocada no meio).
        if (seq !== authLoadSeq) return
        // Só notifica quando o perfil mudou de verdade. Sem isso, INITIAL_SESSION
        // + getSession (e TOKEN_REFRESHED) criam objetos novos a cada evento e o
        // WorkspaceProvider re-roda o load, reabrindo o gate de seleção no meio
        // da sessão.
        if (profile && !sameUser(currentUser, profile)) {
          currentUser = profile
          applyUserPreferences(profile)
          notifyListeners()
        }
      } else {
        if (currentUser) {
          currentUser = null
          notifyListeners()
        }
      }
    })

    // 2. Then restore existing session
    try {
      const { data: { session }, error } = await defaultDb.auth.getSession()
      if (error) {
        console.warn('[Auth] getSession error:', error.message)
      }
      if (session?.user) {
        console.log('[Auth] Session restored for:', session.user.email)
        // Evita fetch duplicado quando o listener INITIAL_SESSION já carregou.
        if (!currentUser || currentUser.id !== session.user.id) {
          const seq = ++authLoadSeq
          const profile = await fetchUserProfileCached(session.user.id)
          if (seq !== authLoadSeq) return currentUser
          if (profile && !sameUser(currentUser, profile)) {
            currentUser = profile
            applyUserPreferences(profile)
            notifyListeners()
          }
        }
      } else {
        console.log('[Auth] No active session')
      }
    } catch (e) {
      console.warn('[Auth] Failed to init:', e)
    }

    return currentUser
  },

  signIn: async (credentials: AuthCredentials): Promise<User> => {
    requireDb()

    // Registra identidade desta tentativa antes de iniciar operações assíncronas
    const signInId = ++signInIdCounter
    currentSignInId = signInId
    const isCurrent = () => currentSignInId === signInId
    signInInFlightCount++
    try {
      const { data, error } = await defaultDb!.auth.signInWithPassword({
        email: credentials.email,
        password: credentials.password,
      })

      if (!isCurrent()) {
        if (error) throw error
        throw new Error('login invalidado por logout ou sessão mais recente')
      }

      if (error) {
        throw error
      }
      if (!data.user) throw new Error('Usuário não retornado')
      if (!isCurrent()) {
        throw new Error('login invalidado por logout ou sessão mais recente')
      }

      // Garante que o login não reutilize uma carga antiga em andamento para
      // a mesma identidade.
      inFlightProfiles.delete(data.user.id)
      const seq = ++authLoadSeq
      if (!isCurrent()) {
        throw new Error('login invalidado por logout ou sessão mais recente')
      }
      let profile = await authService.fetchUserProfile(data.user.id)
      if (seq !== authLoadSeq || !isCurrent()) {
        // O login perdeu validade (logout ou sessão mais recente assumiu).
        throw new Error('login invalidado por logout ou sessão mais recente')
      }

      // If profile doesn't exist (user created before trigger), create it
      if (!profile) {
        profile = await authService.createProfile(data.user.id, data.user.email || credentials.email, '')
      }

      if (seq !== authLoadSeq || !isCurrent()) {
        throw new Error('login invalidado por logout ou sessão mais recente')
      }

      if (!profile) {
        throw new Error('Não foi possível criar o perfil do usuário. Verifique se a tabela profiles existe no Supabase.')
      }

      if (seq !== authLoadSeq || !isCurrent()) {
        throw new Error('login invalidado por logout ou sessão mais recente')
      }

      currentUser = profile
      applyUserPreferences(profile)
      notifyListeners()
      return profile
    } finally {
      // Toda tentativa decrementa seu próprio contador, inclusive se foi
      // invalidada por logout ou por outro login. Não altera a validade das
      // tentativas mais recentes (controlada por currentSignInId).
      signInInFlightCount = Math.max(0, signInInFlightCount - 1)
    }
  },

  signUp: async (data: SignUpData): Promise<User> => {
    requireDb()

    const { data: authData, error } = await defaultDb!.auth.signUp({
      email: data.email,
      password: data.password,
      options: {
        data: { name: data.name },
      },
    })

    if (error) throw error
    if (!authData.user) throw new Error('Usuário não retornado')

    // O perfil pendente é criado pelo trigger do banco (handle_new_user),
    // que roda com SECURITY DEFINER e ignora RLS. O insert direto pelo
    // client falharia com "new row violates row-level security policy"
    // quando ainda não existe sessão no momento do cadastro.
    const now = new Date().toISOString()
    const profile = {
      id: authData.user.id,
      email: data.email,
      name: data.name,
      roleId: 'role-viewer',
      status: 'pending' as const,
      is_super_admin: false,
      workspace_ids: [] as string[],
      accent: 'blue' as const,
      theme_variant: 'dark' as const,
      avatar: '',
      banner: '',
      created_at: now,
      updated_at: now,
    }

    // Don't set currentUser — user is not approved yet
    // But return the profile so the UI can show the pending screen
    notifyListeners()
    return { ...profile, status: 'pending' }
  },

  signOut: async (): Promise<void> => {
    if (!defaultDb) return
    // Invalida carregamentos em andamento para que uma resposta antiga não
    // restaure o usuário após o logout.
    authLoadSeq++
    // Invalida todas as tentativas de signIn em andamento
    currentSignInId = ++signInIdCounter
    inFlightProfiles.clear()
    await defaultDb.auth.signOut()
    currentUser = null
    initialized = false
    notifyListeners()
  },

  getCurrentUser: (): User | null => currentUser,

  updateProfile: async (data: Partial<User>): Promise<User> => {
    if (!currentUser) throw new Error('Não autenticado')
    requireDb()

    const activeSeasonalTheme = seasonalThemeService.getState().activeTheme
    const seasonalLock = activeSeasonalTheme !== null
    const appearanceLock = seasonalLock && activeSeasonalTheme !== 'anono'
    if (data.seasonal_theme_preference !== undefined && !currentUser.is_super_admin) {
      throw new Error('Somente o admin absoluto pode escolher um tema sazonal pessoal.')
    }
    const userPatch: Partial<User> = { ...data }
    const dbPatch = toDbUser(data)

    if (seasonalLock && data.accent !== undefined) {
      // A cor sazonal é somente visual; preserve a preferência original.
      delete dbPatch.accent
      delete userPatch.accent
    }

    if (
      seasonalLock &&
      data.seasonal_theme_preference !== undefined &&
      !(activeSeasonalTheme === 'anono' && data.seasonal_theme_preference === null)
    ) {
      delete dbPatch.seasonal_theme_preference_v2
      delete userPatch.seasonal_theme_preference
    }

    if (appearanceLock && data.theme_variant !== undefined) {
      // GrinchHub e demais eventos travam a aparência; Ano Novo é a exceção
      // e permite atualizar a preferência permanente durante o evento.
      delete dbPatch.theme_variant
      delete userPatch.theme_variant
    }

    // Nada além do tema bloqueado foi enviado: não há o que persistir.
    if (Object.keys(dbPatch).length === 0 && (data.theme_variant !== undefined || data.accent !== undefined || data.seasonal_theme_preference !== undefined)) {
      return currentUser
    }

    const { error } = await defaultDb!
      .from('profiles')
      .update({ ...dbPatch, updated_at: new Date().toISOString() })
      .eq('id', currentUser.id)

    if (error) throw error

    currentUser = { ...currentUser, ...userPatch }
    applyUserPreferences(currentUser)
    notifyListeners()
    return currentUser
  },

  fetchUserProfile: async (userId: string): Promise<User | null> => {
    return fetchUserProfileCached(userId)
  },

  createProfile: async (userId: string, email: string, name: string): Promise<User | null> => {
    if (!defaultDb) return null

    const now = new Date().toISOString()
    const profile = {
      id: userId,
      email,
      name: name || email.split('@')[0],
      roleId: 'role-viewer',
      // F1-B: auto-heal NUNCA cria conta ativa. A aprovação administrativa é a
      // única transição pending → active (fila #283/RPC 072); recriar como
      // active contornaria a autoridade de aprovação para perfis que sumiram.
      status: 'pending',
      is_super_admin: false,
      workspace_ids: [],
      accent: 'blue',
      theme_variant: 'dark',
      avatar: '',
      banner: '',
      created_at: now,
      updated_at: now,
    }

    console.log('[Auth] Creating profile:', profile)

    const { data, error } = await defaultDb
      .from('profiles')
      .insert(toDbUser(profile))
      .select()
      .single()

    if (error) {
      console.error('[Auth] Failed to create profile:', error.message, error)
      return null
    }

    console.log('[Auth] Profile created:', data)
    return fromDbUser(data) as User
  },

  onAuthChange: (callback: (user: User | null) => void) => {
    authListeners.push(callback)
    return () => {
      authListeners = authListeners.filter((l) => l !== callback)
    }
  },

  /** Re-fetch the user profile from Supabase and notify listeners if changed */
  refreshProfile: async (): Promise<User | null> => {
    if (!defaultDb) return currentUser

    const seq = ++authLoadSeq
    const prev = currentUser

    // No in-memory user (e.g., right after signUp) — bootstrap from the session
    if (!prev) {
      const { data: { session }, error } = await defaultDb.auth.getSession()
      if (error || !session?.user) return currentUser

      const profile = await authService.fetchUserProfile(session.user.id)
      if (seq !== authLoadSeq) return currentUser
      if (!profile) return currentUser

      currentUser = profile
      applyUserPreferences(profile)
      notifyListeners()
      return currentUser
    }

    const profile = await authService.fetchUserProfile(prev.id)
    if (seq !== authLoadSeq) return currentUser
    if (!profile) return currentUser

    // Detecção de mudança POR MEMBERSHIPS (design 9.2, §3.3): `workspace_ids` não é
    // usado na detecção; antes do carregamento (loaded=false nos dois lados) nenhum
    // evento é emitido.
    const membershipsChanged =
      profile.membershipsLoaded !== prev.membershipsLoaded ||
      (profile.membershipsLoaded &&
        !areMembershipsEqual(profile.memberships ?? [], prev.memberships ?? []))
    const seasonal = seasonalThemeService.getState()
    const personalSeasonal = profile.is_super_admin ? profile.seasonal_theme_preference ?? null : null
    const desiredTheme = seasonal.loaded
      ? seasonal.activeTheme === 'anono'
        ? profile.theme_variant
        : seasonal.activeTheme ?? personalSeasonal ?? profile.theme_variant
      : personalSeasonal ?? effectiveTheme(profile.theme_variant)
    const desiredAccent = effectiveAccent(profile.accent, new Date(), seasonalThemeService.hasActiveTheme(), seasonal.activeTheme)
    const changed =
      profile.status !== prev.status ||
      profile.roleId !== prev.roleId ||
      profile.is_super_admin !== prev.is_super_admin ||
      profile.seasonal_theme_preference !== prev.seasonal_theme_preference ||
      profile.theme_variant !== prev.theme_variant ||
      // Compara o tema EFETIVO com o que está aplicado no store: assim a
      // virada do ano (GrinchHub → preferência salva) é detectada mesmo com a
      // aba aberta e sem o valor persistido ter mudado.
      desiredTheme !== themeStore.getState().theme ||
      // Compara a cor EFETIVA com o DOM para detectar início/fim da temporada
      // mesmo quando a preferência salva do usuário não mudou.
      desiredAccent !== document.documentElement.getAttribute('data-accent') ||
      membershipsChanged

    if (changed) {
      currentUser = profile
      applyUserPreferences(profile)
      notifyListeners()
    }

    return currentUser
  },

  isConfigured: (): boolean => {
    return !!defaultDb
  },
}
