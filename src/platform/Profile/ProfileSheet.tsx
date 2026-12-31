import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut } from 'lucide-react'
import { useAuth } from '../../core/auth/AuthContext'
import { authService } from '../../core/auth/service'
import { AppearanceSheet } from './AppearanceSheet'
import { accentColor } from '../../core/theme/constants'
import { uploadAvatarToCloudinary, uploadBannerToCloudinary } from '../../lib/cloudinary'
import { icons } from '../../lib/icons'
import { useWorkspace } from '../../core/workspaces/WorkspaceContext'
import { WorkspaceSwitcherSheet } from '../WorkspaceSwitcher/WorkspaceSwitcherSheet'
import { BottomSheet } from '../ui/BottomSheet'
import { AvatarIcon } from './UserAvatar'
import { GrinchProfileBannerOrnaments } from './GrinchProfileDecorations'
import { SecuritySheet } from './SecuritySheet'
import { usePushNotifications } from '../../lib/usePushNotifications'
import { buildPushUser } from '../../lib/buildPushUser'
import { defaultDb as supabase } from '../../lib/supabase'
import { membershipService } from '../../core/memberships/service'
import { getCoordinatorScope, getTeamByManagerMembership } from '../../core/permissions/coordinatorService'

interface ManagedPerson {
  id: string
  name: string
  avatar?: string
}

/** Bolinhas com a foto de quem a pessoa gerencia numa unidade. */
function ManagedPeopleBubbles({ people }: { people: ManagedPerson[] }) {
  const visible = people.slice(0, 8)
  const extra = people.length - visible.length
  return (
    <div className="mt-2">
      <p className="text-[11px] text-fg-muted">
        Gerencia {people.length} {people.length === 1 ? 'pessoa' : 'pessoas'}
      </p>
      <div className="mt-1.5 flex items-center" aria-label={`Equipe gerenciada: ${people.map((p) => p.name).join(', ')}`}>
        {visible.map((person, index) => (
          person.avatar ? (
            <img
              key={person.id}
              src={person.avatar}
              alt={person.name}
              title={person.name}
              className={`h-7 w-7 rounded-full border-2 border-card object-cover ${index > 0 ? '-ml-2' : ''}`}
            />
          ) : (
            <span
              key={person.id}
              title={person.name}
              className={`flex h-7 w-7 items-center justify-center rounded-full border-2 border-card bg-[var(--accent-strong)] text-[11px] font-bold text-white ${index > 0 ? '-ml-2' : ''}`}
            >
              {person.name.trim().charAt(0).toUpperCase() || '?'}
            </span>
          )
        ))}
        {extra > 0 && (
          <span className="-ml-2 flex h-7 w-7 items-center justify-center rounded-full border-2 border-card bg-input text-[10px] font-semibold text-fg-dim">
            +{extra}
          </span>
        )}
      </div>
    </div>
  )
}

interface ProfileSheetProps {
  open: boolean
  onClose: () => void
  passwordChangeRequired?: boolean
}

type Feedback = { type: 'success' | 'error'; message: string } | null

/** Só o suficiente para rejeitar o óbvio; o resto o navegador valida também. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="px-1 pb-2 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">{children}</p>
}

export function ProfileSheet({ open, onClose, passwordChangeRequired = false }: ProfileSheetProps) {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(user?.name || '')
  const [institutionalEmail, setInstitutionalEmail] = useState(user?.institutionalEmail || '')
  const [profileNote, setProfileNote] = useState(user?.profile_note || '')
  const [bannerOverlayEnabled, setBannerOverlayEnabled] = useState(user?.banner_overlay_enabled ?? false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState<'avatar' | 'banner' | null>(null)
  const [feedback, setFeedback] = useState<Feedback>(null)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const avatarRef = useRef<HTMLInputElement>(null)
  const bannerRef = useRef<HTMLInputElement>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [securityOpen, setSecurityOpen] = useState(false)
  const { workspace, assignedWorkspaces } = useWorkspace()
  const [workspaceRoles, setWorkspaceRoles] = useState<Map<string, { slug: string; name: string }>>(new Map())
  const [workspaceManagers, setWorkspaceManagers] = useState<Map<string, { name: string; role: string | null }>>(new Map())
  const [managedPeople, setManagedPeople] = useState<Map<string, ManagedPerson[]>>(new Map())

  // Quem coordena ou lidera vê, em cada unidade, as pessoas que gerencia.
  // Coordenador Multiunidade: lideranças diretas + equipes delas (escopo
  // server-side). Liderança: a própria equipe. Fail-closed: sem escopo,
  // sem bolinhas.
  useEffect(() => {
    let cancelled = false
    // Never render another account's team while the new scope is loading.
    setManagedPeople(new Map())
    if (!user || user.membershipsLoaded !== true) {
      setManagedPeople(new Map())
      return
    }
    void (async () => {
      const byWorkspace = new Map<string, ManagedPerson[]>()
      const add = (workspaceId: string, person: ManagedPerson) => {
        if (person.id === user.id) return
        const list = byWorkspace.get(workspaceId) ?? []
        if (!list.some((p) => p.id === person.id)) list.push(person)
        byWorkspace.set(workspaceId, list)
      }
      const scope = await getCoordinatorScope()
      for (const unit of scope) {
        for (const leader of unit.leaders) {
          if (leader.profile) add(unit.unitId, leader.profile)
          for (const member of leader.members) {
            if (member.profile) add(unit.unitId, member.profile)
          }
        }
      }
      const leaderMemberships = (user.memberships ?? []).filter(
        (membership) =>
          membership.status === 'active' &&
          workspaceRoles.get(membership.role_id)?.slug === 'lider',
      )
      await Promise.all(
        leaderMemberships.map(async (membership) => {
          const team = await getTeamByManagerMembership(membership.id)
          for (const member of team) {
            if (member.profile) add(membership.workspace_id, member.profile)
          }
        }),
      )
      if (!cancelled) setManagedPeople(byWorkspace)
    })()
    return () => { cancelled = true }
  }, [user?.id, user?.membershipsLoaded, user?.memberships, workspaceRoles])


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
    setBannerOverlayEnabled(user?.banner_overlay_enabled ?? false)
    setFeedback(null)
    setEditing(true)
  }

  function fecharEdicao() {
    setName(user?.name || '')
    setInstitutionalEmail(user?.institutionalEmail || '')
    setProfileNote(user?.profile_note || '')
    setBannerOverlayEnabled(user?.banner_overlay_enabled ?? false)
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
  const sobreposicaoAlterada = bannerOverlayEnabled !== (user.banner_overlay_enabled ?? false)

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
        ...(sobreposicaoAlterada ? { banner_overlay_enabled: bannerOverlayEnabled } : {}),
      })
      setEditing(false)
      flash('Perfil atualizado!')
    } catch {
      flash('Erro ao salvar', 'error')
    }
    setSaving(false)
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
      <BottomSheet open={open && !appearanceOpen} onClose={onClose}>
      <div data-testid="perfil-conteudo" className="profile-panel-scrollbar flex-1 overflow-y-auto">
              {/* Banner */}
              <div className="relative h-40 w-full overflow-visible sm:h-48">
                <div className="absolute inset-0 overflow-hidden">
                  {user.banner ? (
                    <img src={user.banner} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="h-full w-full" style={{ backgroundColor: accent + '20' }} />
                  )}
                </div>
                {user.banner_overlay_enabled && <GrinchProfileBannerOrnaments />}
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
              {/* items-start: no modo edição o formulário é mais alto que o
                  avatar; com items-end o avatar descia até o campo de recado. */}
              <div className="relative -mt-12 flex items-start gap-4 px-5 pt-0 pb-4 sm:-mt-14">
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
                      <div className="rounded-xl border border-line bg-card p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-fg">Sobreposição natalina</p>
                            <p className="mt-1 text-xs text-fg-muted">Neve e bolas decorativas sobre a foto do banner. Sua imagem original não será alterada.</p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={bannerOverlayEnabled}
                            aria-label="Sobreposição natalina do banner"
                            onClick={() => setBannerOverlayEnabled((enabled) => !enabled)}
                            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${bannerOverlayEnabled ? 'bg-[var(--accent-strong)]' : 'bg-input'}`}
                          >
                            <span className={`pointer-events-none absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${bannerOverlayEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                          </button>
                        </div>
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
                <section aria-label="Informações dos campi" className="grinch-corner-card mx-5 mb-4 rounded-2xl border border-line bg-card p-4 shadow-[var(--shadow-card)]">
                  <p className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-fg-muted">No LabHub</p>
                  {user.membershipsLoaded !== true ? (
                    <p className="text-sm text-fg-muted">Carregando seus vínculos…</p>
                  ) : (
                    <div className="space-y-2">
                      {(user.memberships ?? [])
                        .filter((membership, index, all) =>
                          membership.status === 'active' &&
                          all.findIndex((candidate) =>
                            candidate.status === 'active' &&
                            candidate.workspace_id === membership.workspace_id,
                          ) === index,
                        )
                        .map((membership) => {
                          const campus = assignedWorkspaces.find((item) => item.id === membership.workspace_id)
                          if (!campus) return null
                          const isCurrent = campus.id === workspace?.id
                          const campusRole = [...new Set(
                            (user.memberships ?? [])
                              .filter((candidate) =>
                                candidate.status === 'active' &&
                                candidate.workspace_id === membership.workspace_id,
                              )
                              .map((candidate) => workspaceRoles.get(candidate.role_id)?.name)
                              .filter((name): name is string => Boolean(name)),
                          )].join(' · ')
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
                                {(managedPeople.get(campus.id)?.length ?? 0) > 0 && (
                                  <ManagedPeopleBubbles people={managedPeople.get(campus.id) ?? []} />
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
                      disabled={saving || uploading !== null || (!nomeAlterado && !emailAlterado && !recadoAlterado && !sobreposicaoAlterada)}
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

              <div className="space-y-8 px-5 pb-6">
                {/* Aparência: personalização fica em uma área dedicada. */}
                <section>
                  <SectionTitle>Personalização</SectionTitle>
                  <button
                    type="button"
                    onClick={() => setAppearanceOpen(true)}
                    className={`grinch-corner-card ${rowClass()} rounded-xl bg-card shadow-[var(--shadow-card)]`}
                  >
                    <div className={tileClass('muted')}>
                      <icons.nav.settings size={18} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-fg">Aparência</p>
                      <p className="text-[11px] text-fg-muted">Temas, cores e personalização</p>
                    </div>
                    <icons.ui.chevronRight size={16} className="shrink-0 text-fg-muted" />
                  </button>
                </section>

                {/* Conta */}
                <section>
                  <SectionTitle>Conta</SectionTitle>
                  <div className="grinch-corner-card divide-y divide-line rounded-xl bg-card shadow-[var(--shadow-card)]">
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
                        <p className="text-[11px] text-fg-muted">{passwordChangeRequired ? 'Senha temporária: altere sua senha' : 'Senha e biometria para entrar'}</p>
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
                    <button type="button" onClick={goAdmin} className={`grinch-corner-card ${rowClass()} rounded-xl bg-card shadow-[var(--shadow-card)]`}>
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
                  className={`grinch-corner-card ${rowClass()} rounded-xl bg-card shadow-[var(--shadow-card)]`}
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

      <AppearanceSheet open={open && appearanceOpen} onClose={() => setAppearanceOpen(false)} />

      <WorkspaceSwitcherSheet
        open={switcherOpen}
        workspaces={assignedWorkspaces}
        onClose={() => setSwitcherOpen(false)}
      />

      <SecuritySheet open={securityOpen} onClose={() => setSecurityOpen(false)} passwordChangeRequired={passwordChangeRequired} />
    </>
  )
}
