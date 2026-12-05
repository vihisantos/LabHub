import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { useAuth } from '../../core/auth/AuthContext'
import { authService } from '../../core/auth/service'
import type { Accent, ThemePreference } from '../../core/auth/types'
import { themeStore } from '../../core/theme/store'
import { useTheme } from '../../lib/ThemeContext'
import { seasonalThemeService } from '../../core/theme/seasonalThemeService'
import { ACCENTS, THEMES, accentColor } from '../../core/theme/constants'
import {
  SEASONAL_ACCENT_BLOCKED_MESSAGE,
  SEASONAL_THEME_BLOCKED_MESSAGE,
} from '../../core/theme/seasonal'
import { uploadAvatarToCloudinary, uploadBannerToCloudinary } from '../../lib/cloudinary'
import { icons } from '../../lib/icons'
import { useWorkspace } from '../../core/workspaces/WorkspaceContext'
import { WorkspaceSwitcherSheet } from '../WorkspaceSwitcher/WorkspaceSwitcherSheet'
import { BottomSheet } from '../ui/BottomSheet'
import { AvatarIcon } from './UserAvatar'
import { SecuritySheet } from './SecuritySheet'
import { usePushNotifications } from '../../lib/usePushNotifications'
import { buildPushUser } from '../../lib/buildPushUser'
import { defaultDb as supabase } from '../../lib/supabase'
import { membershipService } from '../../core/memberships/service'

interface ProfileSheetProps {
  open: boolean
  onClose: () => void
}

type Feedback = { type: 'success' | 'error'; message: string } | null

/** Só o suficiente para rejeitar o óbvio; o resto o navegador valida também. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{children}</p>
}

export function ProfileSheet({ open, onClose }: ProfileSheetProps) {
  const { user, signOut } = useAuth()
  const { theme: activeTheme, seasonalActive } = useTheme()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(user?.name || '')
  const [institutionalEmail, setInstitutionalEmail] = useState(user?.institutionalEmail || '')
  const [profileNote, setProfileNote] = useState(user?.profile_note || '')
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState<'avatar' | 'banner' | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [seasonalState, setSeasonalState] = useState(() => seasonalThemeService.getState())
  const [seasonalMode, setSeasonalMode] = useState<'automatic' | 'manual'>(() => seasonalThemeService.getState().control.mode)
  const [seasonalThemeId, setSeasonalThemeId] = useState(() => seasonalThemeService.getState().control.active_theme_id ?? '')
  const [savingSeasonal, setSavingSeasonal] = useState(false)
  const avatarRef = useRef<HTMLInputElement>(null)
  const bannerRef = useRef<HTMLInputElement>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const { workspace, assignedWorkspaces } = useWorkspace()
  const [workspaceRoles, setWorkspaceRoles] = useState<Map<string, { slug: string; name: string }>>(new Map())
  const [workspaceManagers, setWorkspaceManagers] = useState<Map<string, { name: string; role: string | null }>>(new Map())

  useEffect(() => {
    const unsubscribe = seasonalThemeService.subscribe((next) => {
      setSeasonalState(next)
      setSeasonalMode(next.control.mode)
      setSeasonalThemeId(next.control.active_theme_id ?? '')
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    let cancelled = false
    const roleIds = user?.memberships?.filter((membership) => membership.status === 'active').map((membership) => membership.role_id) ?? []
    membershipService.resolveRoleInfo(roleIds).then((roles) => {
      if (!cancelled) setWorkspaceRoles(roles)
    })
    return () => { cancelled = true }
  }, [user?.memberships])

  useEffect(() => {
    let cancelled = false
    if (!user || !supabase || user.membershipsLoaded !== true) {
      setWorkspaceManagers(new Map())
      return
    }
    supabase.rpc('get_my_membership_managers').then(({ data, error }) => {
      if (cancelled) return
      if (error) {
        setWorkspaceManagers(new Map())
        return
      }
      const managers = new Map<string, { name: string; role: string | null }>()
      for (const row of data ?? []) {
        if (row.workspace_id && row.manager_name) {
          managers.set(row.workspace_id, { name: row.manager_name, role: row.manager_role || null })
        }
      }
      setWorkspaceManagers(managers)
    })
    return () => { cancelled = true }
  }, [user?.id, user?.membershipsLoaded, user?.memberships])
  const pushUser = useMemo(() => (user ? buildPushUser(user) : null), [user])
  const { supported, permission, subscribed, loading: pushLoading, error: pushError, subscribe } = usePushNotifications(
    '/api/push/subscribe',
    pushUser,
  )
  const [testingPush, setTestingPush] = useState(false)
  const [testingLocalPush, setTestingLocalPush] = useState(false)
  const [pushTestResult, setPushTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  const pushActive = subscribed && permission === 'granted'

  async function currentPushRegistration() {
    if (!('serviceWorker' in navigator)) {
      throw new Error('Este navegador não oferece Service Worker.')
    }
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription?.endpoint) {
      throw new Error('A inscrição Push deste dispositivo não está ativa. Reative as notificações.')
    }
    return { registration, subscription }
  }

  async function handleTestPush() {
    setTestingPush(true)
    setPushTestResult(null)
    try {
      const { subscription } = await currentPushRegistration()
      if (!supabase) throw new Error('Supabase não configurado')
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error('Sessão expirada. Faça login novamente.')
      const res = await fetch('/api/push/test-device', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + session.access_token,
        },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Erro ao enviar a notificação de teste')
      if (data.sent !== true || data.status !== 'accepted') {
        throw new Error('O servidor não confirmou a aceitação do Push para este dispositivo.')
      }
      setPushTestResult({
        ok: true,
        message: 'O provedor aceitou o Push para este dispositivo. Isso não confirma exibição; se não apareceu, faça o teste local.',
      })
    } catch (e) {
      setPushTestResult({ ok: false, message: e instanceof Error ? e.message : 'Erro ao testar a notificação' })
    } finally {
      setTestingPush(false)
    }
  }

  async function handleLocalPushTest() {
    setTestingLocalPush(true)
    setPushTestResult(null)
    try {
      const { registration } = await currentPushRegistration()
      await registration.showNotification('LabHub · teste local', {
        body: 'Se este aviso apareceu, o navegador consegue exibir notificações.',
        icon: '/logo-192.png',
      })
      setPushTestResult({
        ok: true,
        message: 'Teste local solicitado. Se não apareceu, confira as notificações do navegador e do sistema (Não Perturbe).',
      })
    } catch (e) {
      setPushTestResult({
        ok: false,
        message: e instanceof Error ? e.message : 'O navegador não conseguiu exibir a notificação local.',
      })
    } finally {
      setTestingLocalPush(false)
    }
  }

  if (!user) return null

  // O evento global define o tema efetivo; a preferência permanente do usuário
  // não é alterada e será restaurada quando o evento terminar.
  const activeSeasonalLabel = seasonalState.events.find((event) => event.theme_key === seasonalState.activeTheme)?.label
  const seasonalLockLabel = activeSeasonalLabel === 'GrinchHub' ? 'CONFISCADO PELO GRINCH' : 'APARÊNCIA BLOQUEADA PELO EVENTO'
  const accentLocked = seasonalActive

  const accent = accentColor(user.accent)
  const emailInstitucional = user.institutionalEmail?.trim() || ''

  // Mostrar o @labhub como se fosse o contato real seria a mentira que o campo
  // institucional existe para evitar: ele é provisório, não é onde a pessoa é
  // encontrada. O contato institucional é mostrado quando existe; o da conta
  // fica como segunda linha, menor, para não se perder de onde se entra.
  const contato = emailInstitucional || 'E-mail institucional não informado'
  const mostrarEmailDaConta = emailInstitucional !== user.email

  function flash(msg: string, type: 'success' | 'error' = 'success') {
    setFeedback({ type, message: msg })
    setTimeout(() => setFeedback(null), 3000)
  }

  function abrirEdicao() {
    // Sem isto, o rascunho anterior sobrevive a um Cancelar e reaparece na
    // próxima abertura, com a tela já mostrando "editando" e nada editável.
    setName(user?.name || '')
    setInstitutionalEmail(user?.institutionalEmail || '')
    setProfileNote(user?.profile_note || '')
    setFeedback(null)
    setEditing(true)
  }

  function fecharEdicao() {
    setName(user?.name || '')
    setInstitutionalEmail(user?.institutionalEmail || '')
    setProfileNote(user?.profile_note || '')
    setFeedback(null)
    setEditing(false)
  }

  async function handleBannerUpload(file: File) {
    setUploading('banner')
    try {
      const url = await uploadBannerToCloudinary(file)
      await authService.updateProfile({ banner: url })
      flash('Banner atualizado!')
    } catch {
      flash('Erro ao enviar banner', 'error')
    }
    setUploading(null)
  }

  async function handleAvatarUpload(file: File) {
    setUploading('avatar')
    try {
      const url = await uploadAvatarToCloudinary(file)
      await authService.updateProfile({ avatar: url })
      flash('Foto atualizada!')
    } catch {
      flash('Erro ao enviar foto', 'error')
    }
    setUploading(null)
  }

  const nomeAlterado = name.trim() !== user.name
  const emailAlterado = institutionalEmail.trim() !== emailInstitucional
  const recadoAlterado = profileNote.trim() !== (user.profile_note?.trim() || '')

  async function handleSave() {
    const trimmedName = name.trim()
    if (!trimmedName) {
      flash('O nome não pode ficar vazio', 'error')
      return
    }
    const trimmedEmail = institutionalEmail.trim()
    if (trimmedEmail && !EMAIL_RE.test(trimmedEmail)) {
      flash('E-mail institucional inválido', 'error')
      return
    }
    setSaving(true)
    try {
      // Vazio vira null, não '': a coluna distingue "não informado" de
      // "informado como string vazia", e só a primeira faz sentido.
      await authService.updateProfile({
        name: trimmedName,
        institutionalEmail: trimmedEmail || null,
        ...(recadoAlterado ? { profile_note: profileNote.trim() || null } : {}),
      })
      setEditing(false)
      flash('Perfil atualizado!')
    } catch {
      flash('Erro ao salvar', 'error')
    }
    setSaving(false)
  }

  async function handleSeasonalControlSave() {
    if (!user?.is_super_admin) return
    setSavingSeasonal(true)
    try {
      await seasonalThemeService.updateControl({
        mode: seasonalMode,
        active_theme_id: seasonalMode === 'manual' ? seasonalThemeId || null : null,
      })
      flash('Controle sazonal atualizado!')
    } catch (error) {
      console.error('[Profile] Falha ao atualizar controle sazonal:', error)
      flash('Não foi possível atualizar o evento sazonal.', 'error')
    } finally {
      setSavingSeasonal(false)
    }
  }

  async function handleAccentChange(a: Accent) {
    if (!user) return
    if (accentLocked) {
      flash(SEASONAL_ACCENT_BLOCKED_MESSAGE, 'error')
      return
    }
    themeStore.apply(user.theme_variant, a)
    await authService.updateProfile({ accent: a })
  }

  async function handleThemeChange(t: ThemePreference) {
    if (!user) return
    if (seasonalActive) {
      // Barreira de UI adicional; a camada de perfil e o RLS também protegem a preferência.
      flash(SEASONAL_THEME_BLOCKED_MESSAGE, 'error')
      return
    }
    themeStore.apply(t, user.accent)
    await authService.updateProfile({ theme_variant: t })
  }

  async function handleSignOut() {
    await signOut()
    navigate('/login')
  }

  function goAdmin() {
    onClose()
    navigate('/admin')
  }

  function rowClass() {
    // min-h-11 é explícito mesmo com o tile de 40px + py-3 já passando de 64px:
    // o alvo mínimo fica no markup, não numa conta de padding.
    return 'flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-card-hover'
  }

  function tileClass(tom: 'muted' | 'warn' | 'bad' | 'good') {
    const fundo = {
      muted: 'bg-input text-fg-muted',
      warn: 'bg-amber-500/10 text-amber-500',
      bad: 'bg-red-500/10 text-red-500',
      good: 'bg-emerald-500/10 text-emerald-500',
    }[tom]
    return `flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${fundo}`
  }

  return (
    <>
      <BottomSheet open={open} onClose={onClose}>
      <div data-testid="perfil-conteudo" className="profile-panel-scrollbar flex-1 overflow-y-auto">
              {/* Banner */}
              <div className="relative h-40 w-full overflow-hidden sm:h-48">
                {user.banner ? (
                  <img src={user.banner} alt="" className="h-full w-full object-cover" />
                ) : (
                  <div className="h-full w-full" style={{ backgroundColor: accent + '20' }} />
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Fechar perfil"
                  className="absolute right-4 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm transition-colors hover:bg-black/65"
                >
                  <icons.ui.close size={18} />
                </button>
                <input
                  ref={bannerRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) handleBannerUpload(file)
                    e.target.value = ''
                  }}
                />
                {editing && (
                  <button
                    type="button"
                    onClick={() => bannerRef.current?.click()}
                    disabled={uploading === 'banner'}
                    aria-label="Alterar banner"
                    className="absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-xl bg-black/50 text-white backdrop-blur-sm transition-colors hover:bg-black/70 disabled:opacity-60"
                  >
                    {uploading === 'banner' ? (
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    ) : (
                      <icons.ui.camera size={18} />
                    )}
                  </button>
                )}
              </div>

              {/* Avatar + identidade */}
              <div className="relative -mt-12 flex items-end gap-4 px-5 pt-0 pb-4 sm:-mt-14">
                <div className="relative shrink-0">
                  <div className="h-24 w-24 overflow-hidden rounded-full border-2 border-surface bg-surface">
                    <AvatarIcon user={user} size={96} />
                  </div>
                  <input
                    ref={avatarRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) handleAvatarUpload(file)
                      e.target.value = ''
                    }}
                  />
                  {editing && (
                    <button
                      type="button"
                      onClick={() => avatarRef.current?.click()}
                      disabled={uploading === 'avatar'}
                      aria-label="Alterar foto"
                      className="absolute -bottom-2 -right-2 flex h-11 w-11 items-center justify-center rounded-full border-2 border-surface bg-card text-fg-muted transition-colors hover:text-fg disabled:opacity-60"
                    >
                      {uploading === 'avatar' ? (
                        <div className="h-4 w-4 animate-spin rounded-full border-2 border-fg-muted border-t-transparent" />
                      ) : (
                        <icons.ui.camera size={16} />
                      )}
                    </button>
                  )}
                </div>

                <div className="min-w-0 flex-1 pb-1 pt-14">
                  {editing ? (
                    <div className="space-y-2">
                      <div>
                        <label htmlFor="perfil-nome" className="mb-1 block text-[11px] font-medium text-fg-muted">
                          Nome
                        </label>
                        <input
                          id="perfil-nome"
                          type="text"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="perfil-email" className="mb-1 block text-[11px] font-medium text-fg-muted">
                          E-mail institucional
                        </label>
                        <input
                          id="perfil-email"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          placeholder="nome@univ.edu"
                          value={institutionalEmail}
                          onChange={(e) => setInstitutionalEmail(e.target.value)}
                          className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-dim focus:border-[var(--accent)] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label htmlFor="perfil-recado" className="mb-1 block text-[11px] font-medium text-fg-muted">Recado do perfil</label>
                        <textarea
                          id="perfil-recado"
                          value={profileNote}
                          onChange={(e) => setProfileNote(e.target.value.slice(0, 160))}
                          maxLength={160}
                          rows={2}
                          placeholder="Compartilhe uma informação útil sobre você"
                          className="w-full resize-none rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-fg-dim focus:border-[var(--accent)] focus:outline-none"
                        />
                        <p className="mt-1 text-right text-[10px] text-fg-muted">{profileNote.length}/160</p>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="truncate text-base font-bold text-fg">{user.name}</p>
                      {user.profile_note && <p className="mt-1 line-clamp-2 text-xs italic text-fg-dim">“{user.profile_note}”</p>}
                      <p
                        className={`truncate text-xs ${emailInstitucional ? 'text-fg-dim' : 'text-fg-muted italic'}`}
                      >
                        {contato}
                      </p>
                      {mostrarEmailDaConta && (
                        <p className="truncate text-[10px] text-fg-muted">{user.email}</p>
                      )}
                    </>
                  )}
                </div>
              </div>

              {!editing && (
                <section aria-label="Informações dos campi" className="mx-5 mb-4 rounded-2xl border border-line bg-card p-4 shadow-[var(--shadow-card)]">
                  <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">No LabHub</p>
                  {user.membershipsLoaded !== true ? (
                    <p className="text-sm text-fg-muted">Carregando seus vínculos…</p>
                  ) : (
                    <div className="space-y-2">
                      {(user.memberships ?? [])
                        .filter((membership) => membership.status === 'active')
                        .map((membership) => {
                          const campus = assignedWorkspaces.find((item) => item.id === membership.workspace_id)
                          if (!campus) return null
                          const isCurrent = campus.id === workspace?.id
                          const campusRole = workspaceRoles.get(membership.role_id)?.name
                          return (
                            <div key={membership.id} className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-surface px-3 py-3">
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-fg">{campus.name}{isCurrent ? ' · atual' : ''}</p>
                                {campus.location && <p className="mt-0.5 truncate text-[11px] text-fg-muted">{campus.location}</p>}
                                {workspaceManagers.get(campus.id) && (
                                  <p className="mt-1 truncate text-[11px] text-fg-muted">
                                    Gestor: <span className="font-medium text-fg-dim">{workspaceManagers.get(campus.id)?.name}</span>
                                    {workspaceManagers.get(campus.id)?.role ? ` · ${workspaceManagers.get(campus.id)?.role}` : ''}
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 rounded-full bg-card px-2.5 py-1 text-xs font-medium text-fg-dim">
                                {campusRole || (user.is_super_admin ? 'Administrador' : 'Cargo não informado')}
                              </span>
                            </div>
                          )
                        })}
                      {(user.memberships ?? []).filter((membership) => membership.status === 'active').length === 0 && (
                        <p className="text-sm text-fg-muted">{user.is_super_admin ? 'Acesso administrativo global' : 'Nenhum vínculo ativo encontrado'}</p>
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Alterar / Salvar */}
              <div className="px-5 pb-4">
                {editing ? (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleSave}
                      disabled={saving || uploading !== null || (!nomeAlterado && !emailAlterado && !recadoAlterado)}
                      className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold text-white transition-opacity disabled:opacity-50"
                      // --accent-strong, não --accent: branco sobre o accent puro
                      // fica entre 2.43:1 (ciano) e 3.97:1 (roxo) e reprova em
                      // todos os quatro. Sobre --accent-strong fica 4.70:1 a 5.30:1.
                      style={{ backgroundColor: 'var(--accent-strong)' }}
                    >
                      {saving ? 'Salvando…' : 'Salvar'}
                    </button>
                    <button
                      type="button"
                      onClick={fecharEdicao}
                      disabled={saving}
                      className="min-h-11 shrink-0 rounded-xl border border-line px-4 text-sm font-semibold text-fg-dim transition-colors hover:text-fg disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={abrirEdicao}
                    className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-line bg-card text-sm font-semibold text-fg transition-colors hover:bg-card-hover"
                  >
                    <icons.ui.edit size={15} />
                    Alterar perfil
                  </button>
                )}
              </div>

              {feedback && (
                <div
                  role="status"
                  className={`mx-5 mb-4 rounded-xl p-3 text-xs font-medium ${
                    feedback.type === 'success'
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                      : 'bg-red-500/10 text-red-600 dark:text-red-400'
                  }`}
                >
                  {feedback.message}
                </div>
              )}

              <div className="space-y-5 px-5 pb-6">
                {/* Aparência */}
                <section>
                  <SectionTitle>Aparência</SectionTitle>
                  <div className="rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
                    <p className="mb-2 text-xs font-semibold text-fg-muted">Cor de destaque</p>
                    {accentLocked ? (
                      <div
                        className="mb-4 flex h-11 w-full items-center justify-center rounded-xl bg-card px-3 text-center text-xs font-semibold tracking-wide text-fg-muted"
                        style={{
                          backgroundImage:
                            'repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--color-fg-muted) 35%, transparent) 6px 8px)',
                        }}
                        role="status"
                        aria-label={SEASONAL_ACCENT_BLOCKED_MESSAGE}
                      >
                        {seasonalLockLabel}
                      </div>
                    ) : (
                      <div className="mb-4 flex flex-wrap gap-3">
                      {ACCENTS.map((a) => {
                        const ativo = user.accent === a.value
                        return (
                          <button
                            key={a.value}
                            type="button"
                            // O nome vem por aria-label/title porque não há texto
                            // visível: a cor É a amostra, e o texto repetia a cor
                            // duas vezes (no rótulo e no ponto) — malhando.
                            aria-label={a.label}
                            aria-pressed={ativo}
                            aria-disabled={accentLocked}
                            title={accentLocked ? SEASONAL_ACCENT_BLOCKED_MESSAGE : a.label}
                            onClick={() => handleAccentChange(a.value)}
                            onMouseEnter={() => themeStore.previewAccent(a.value)}
                            onMouseLeave={() => themeStore.resetAccent()}
                            className={`h-11 w-11 shrink-0 rounded-full transition-transform motion-reduce:transition-none motion-reduce:hover:scale-100 ${
                              accentLocked ? 'cursor-not-allowed opacity-40' : ativo ? 'ring-2 ring-fg ring-offset-2 ring-offset-card' : 'hover:scale-105'
                            }`}
                            style={{ backgroundColor: a.color }}
                          />
                        )
                      })}
                    </div>
                    )}

                    <p className="mb-2 text-xs font-semibold text-fg-muted">Aparência padrão</p>
                    
                    <div className="flex gap-2">
                      {seasonalActive && (
                        <div
                          className="flex-[3] flex min-h-11 items-center justify-center rounded-xl bg-card px-3 text-center text-xs font-semibold tracking-wide text-fg-muted"
                          style={{
                            backgroundImage:
                              'repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--color-fg-muted) 35%, transparent) 6px 8px)',
                          }}
                          role="status"
                          aria-label={SEASONAL_THEME_BLOCKED_MESSAGE}
                        >
                          {seasonalLockLabel}
                        </div>
                      )}
                      {!seasonalActive && THEMES.map((t) => {
                        const Icon = t.icon
                        const isActive = activeTheme === t.value
                        const locked = false
                        return (
                          <button
                            key={t.value}
                            type="button"
                            aria-pressed={isActive}
                            aria-disabled={locked}
                            title={locked ? SEASONAL_THEME_BLOCKED_MESSAGE : undefined}
                            onClick={() => handleThemeChange(t.value)}
                            className={`relative flex min-h-11 flex-1 items-center justify-center gap-2 overflow-hidden rounded-xl text-sm font-medium transition-all motion-reduce:transition-none ${
                              locked ? 'cursor-not-allowed opacity-40' : ''
                            } ${
                              isActive ? 'ring-2 ring-offset-2 ring-offset-card' : 'bg-input text-fg-muted hover:text-fg'
                            }`}
                            style={isActive ? { backgroundColor: accent + '1a', color: accent } : undefined}
                          >
                            <Icon size={15} />
                            {t.label}
                            {locked && (
                              <span
                                aria-hidden="true"
                                data-testid={`theme-lock-${t.value}`}
                                className="pointer-events-none absolute inset-0 flex items-center justify-center"
                              >
                                <span className="h-0.5 w-[140%] -rotate-12 rounded-full bg-red-500" />
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                  <div className="mt-4 rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
                    <p className="mb-1 text-xs font-semibold text-fg-muted">Temas especiais</p>
                    <p className="text-sm text-fg-muted">
                      Novos temas especiais, como times e coleções visuais, aparecerão aqui para escolha livre.
                    </p>
                  </div>

                  <div className="mt-4 rounded-xl bg-card p-4 shadow-[var(--shadow-card)]">
                    <p className="mb-1 text-xs font-semibold text-fg-muted">Temas sazonais</p>
                    <p className="text-sm font-semibold text-fg">
                      {seasonalState.activeTheme
                        ? 'Ativo agora: ' + (seasonalState.events.find((event) => event.theme_key === seasonalState.activeTheme)?.label ?? 'Tema sazonal')
                        : 'Nenhum evento sazonal ativo'}
                    </p>
                    {!user.is_super_admin ? (
                      <p className="mt-1 text-xs text-fg-muted">
                        Os temas sazonais são aplicados automaticamente durante seus eventos e não podem ser alterados pelos usuários.
                      </p>
                    ) : (
                      <div className="mt-3 space-y-3">
                        <div>
                          <label htmlFor="seasonal-theme-mode" className="mb-1 block text-xs font-medium text-fg-muted">
                            Controle do evento
                          </label>
                          <select
                            id="seasonal-theme-mode"
                            value={seasonalMode}
                            onChange={(event) => setSeasonalMode(event.target.value as 'automatic' | 'manual')}
                            className="min-h-11 w-full rounded-lg border border-line bg-input px-3 text-sm text-fg"
                          >
                            <option value="automatic">Automático pelo calendário</option>
                            <option value="manual">Controle manual</option>
                          </select>
                        </div>
                        {seasonalMode === 'manual' && (
                          <div>
                            <label htmlFor="seasonal-theme-selection" className="mb-1 block text-xs font-medium text-fg-muted">
                              Tema sazonal
                            </label>
                            <select
                              id="seasonal-theme-selection"
                              value={seasonalThemeId}
                              onChange={(event) => setSeasonalThemeId(event.target.value)}
                              className="min-h-11 w-full rounded-lg border border-line bg-input px-3 text-sm text-fg"
                            >
                              <option value="">Desativar evento sazonal</option>
                              {seasonalState.events.map((event) => (
                                <option key={event.id} value={event.id} disabled={!event.enabled}>
                                  {event.label}{!event.enabled ? ' (desativado)' : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={handleSeasonalControlSave}
                          disabled={savingSeasonal}
                          className="min-h-11 w-full rounded-lg bg-[var(--accent-strong)] px-3 text-sm font-semibold text-white transition-opacity disabled:opacity-60"
                        >
                          {savingSeasonal ? 'Salvando…' : 'Aplicar controle sazonal'}
                        </button>
                        <p className="text-[11px] text-fg-muted">
                          Apenas o admin absoluto pode alterar este controle global.
                        </p>
                      </div>
                    )}
                  </div>
                </section>

                {/* Conta */}
                <section>
                  <SectionTitle>Conta</SectionTitle>
                  <div className="divide-y divide-line overflow-hidden rounded-xl bg-card shadow-[var(--shadow-card)]">
                    {/* Notificações — estado real, por isso a cor é de estado */}
                    <div className="flex items-center gap-3 px-4 py-3">
                      <div
                        className={tileClass(
                          pushLoading ? 'muted' : pushActive ? 'good' : permission === 'denied' ? 'bad' : 'warn',
                        )}
                      >
                        {pushLoading ? (
                          <icons.ui.clock size={18} />
                        ) : pushActive ? (
                          <icons.ui.checkCircle size={18} />
                        ) : permission === 'denied' ? (
                          <icons.ui.alertTriangle size={18} />
                        ) : (
                          <icons.ui.bellRing size={18} />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-fg">
                          {pushLoading
                            ? 'Notificações'
                            : !supported
                              ? 'Push não suportado'
                              : pushActive
                                ? 'Push ativo'
                                : permission === 'denied'
                                  ? 'Push bloqueado'
                                  : 'Push desativado'}
                        </p>
                        <p className="text-[11px] text-fg-muted">
                          {pushLoading
                            ? 'Verificando…'
                            : !supported
                              ? 'Este navegador não suporta notificações'
                              : pushActive
                                ? 'Você recebe avisos neste dispositivo'
                                : permission === 'denied'
                                  ? 'Bloqueado pelo navegador — libere nas configurações'
                                  : 'Ative para receber avisos de chamados e estoque'}
                        </p>
                        {pushError && <p className="mt-1 text-[11px] text-red-500">{pushError}</p>}
                        {pushTestResult && (
                          <p className={`mt-1 text-[11px] ${pushTestResult.ok ? 'text-emerald-500' : 'text-red-500'}`}>
                            {pushTestResult.message}
                          </p>
                        )}
                      </div>
                      {!pushLoading && supported && !pushActive && (
                        <button
                          type="button"
                          onClick={subscribe}
                          className="min-h-11 shrink-0 rounded-lg bg-amber-500 px-3 text-xs font-medium text-white transition-colors hover:bg-amber-400"
                        >
                          {permission === 'denied' ? 'Reativar' : 'Ativar'}
                        </button>
                      )}
                      {!pushLoading && supported && pushActive && (
                        <div className="flex shrink-0 gap-1.5">
                          <button
                            type="button"
                            onClick={handleTestPush}
                            disabled={testingPush || testingLocalPush}
                            aria-label={testingPush ? 'Enviando notificação de teste' : 'Testar notificação'}
                            className="min-h-11 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-input disabled:opacity-60"
                          >
                            {testingPush ? 'Enviando…' : 'Push'}
                          </button>
                          <button
                            type="button"
                            onClick={handleLocalPushTest}
                            disabled={testingPush || testingLocalPush}
                            aria-label="Testar exibição local"
                            className="min-h-11 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-fg transition-colors hover:bg-input disabled:opacity-60"
                          >
                            {testingLocalPush ? 'Testando…' : 'Local'}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Segurança */}
                    <button type="button" onClick={() => setSecurityOpen(true)} className={rowClass()}>
                      <div className={tileClass('muted')}>
                        <icons.ui.shield size={18} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-fg">Segurança</p>
                        <p className="text-[11px] text-fg-muted">Biometria para entrar sem senha</p>
                      </div>
                      <icons.ui.chevronRight size={16} className="shrink-0 text-fg-muted" />
                    </button>

                    {/* Workspace */}
                    <button type="button" onClick={() => setSwitcherOpen(true)} className={rowClass()}>
                      <div className={tileClass('muted')}>
                        <icons.ui.home size={18} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-fg">Workspace</p>
                        <p className="text-[11px] text-fg-muted">
                          {workspace?.name || 'Selecionar workspace'}
                          {workspace?.location ? ` · ${workspace.location}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold text-fg-muted">Trocar</span>
                      <icons.ui.chevronRight size={16} className="shrink-0 text-fg-muted" />
                    </button>
                  </div>
                </section>

                {/* Administração */}
                {user.is_super_admin && (
                  <section>
                    <SectionTitle>Administração</SectionTitle>
                    <button type="button" onClick={goAdmin} className={`${rowClass()} rounded-xl bg-card shadow-[var(--shadow-card)]`}>
                      <div className={tileClass('muted')}>
                        <icons.nav.settings size={18} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-fg">Configurações do Admin</p>
                        <p className="text-[11px] text-fg-muted">Administração, notificações e logs</p>
                      </div>
                      <icons.ui.chevronRight size={16} className="shrink-0 text-fg-muted" />
                    </button>
                  </section>
                )}

                {/* Tour de onboarding */}
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    setTimeout(() => (window as any).__restartOnboardingTour?.(), 300)
                  }}
                  className={`${rowClass()} rounded-xl bg-card shadow-[var(--shadow-card)]`}
                >
                  <div className={tileClass('muted')}>
                    <icons.ui.helpCircle size={18} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-fg">Tour de onboarding</p>
                    <p className="text-[11px] text-fg-muted">Rever o guia de introdução à plataforma</p>
                  </div>
                  <icons.ui.chevronRight size={16} className="shrink-0 text-fg-muted" />
                </button>

                {/* Sair — destrutivo, então fica sozinho, no fim, com folga */}
                <button
                  id="btn-logout"
                  type="button"
                  onClick={handleSignOut}
                  className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-red-500/10 py-3 text-sm font-semibold text-red-500 transition-colors hover:bg-red-500/15"
                >
                  <LogOut size={16} />
                  Sair da conta
                </button>
              </div>
            </div>
      </BottomSheet>

      <WorkspaceSwitcherSheet
        open={switcherOpen}
        workspaces={assignedWorkspaces}
        onClose={() => setSwitcherOpen(false)}
      />

      <SecuritySheet open={securityOpen} onClose={() => setSecurityOpen(false)} />
    </>
  )
}
