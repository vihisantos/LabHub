import { useCallback, useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Fingerprint, ShieldCheck, Plus, Trash2, Pencil, X, Eye, EyeOff, KeyRound, CheckCircle2 } from 'lucide-react'
import { securityService, browserSupportsPasskey, type PasskeyItem } from '../../core/auth/securityService'

interface SecuritySheetProps {
  open: boolean
  onClose: () => void
  passwordChangeRequired?: boolean
}

export function SecuritySheet({ open, onClose, passwordChangeRequired = false }: SecuritySheetProps) {
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([])
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [passkeyError, setPasskeyError] = useState<string | null>(null)
  const [passkeysLoading, setPasskeysLoading] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [visiblePasswordFields, setVisiblePasswordFields] = useState<Record<string, boolean>>({})
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [passwordChangeSuccess, setPasswordChangeSuccess] = useState(false)
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const canPasskey = browserSupportsPasskey()

  const load = useCallback(async () => {
    setPasskeyError(null)
    setPasskeysLoading(true)
    try {
      const p = await securityService.listPasskeys()
      setPasskeys(p)
    } catch (error) {
      setPasskeyError(error instanceof Error ? error.message : 'Não foi possível consultar as Passkeys.')
    } finally {
      setPasskeysLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) {
      setFeedback(null)
      setShowPasswordForm(false)
      setPasswordChangeSuccess(false)
      setVisiblePasswordFields({})
      load()
    }
  }, [open, load])

  function flash(msg: string, type: 'success' | 'error' = 'success') {
    setFeedback({ type, message: msg })
    setTimeout(() => setFeedback(null), 3000)
  }

  async function handleChangePassword() {
    if (!currentPassword || !newPassword || !confirmPassword) {
      flash('Preencha os três campos de senha.', 'error')
      return
    }
    if (newPassword.length < 8 || !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
      flash('Use ao menos 8 caracteres, com maiúscula, minúscula, número e caractere especial.', 'error')
      return
    }
    if (newPassword !== confirmPassword) {
      flash('A confirmação não corresponde à nova senha.', 'error')
      return
    }
    if (newPassword === currentPassword) {
      flash('Escolha uma senha diferente da atual.', 'error')
      return
    }
    setPasswordBusy(true)
    try {
      await securityService.changePassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setShowPasswordForm(false)
      setVisiblePasswordFields({})
      setFeedback(null)
      setPasswordChangeSuccess(true)
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Não foi possível alterar a senha.', 'error')
    } finally {
      setPasswordBusy(false)
    }
  }

  async function handleRegisterPasskey() {
    setBusy(true)
    try {
      const res = await securityService.registerPasskey()
      if (!res.ok) {
        flash(res.error || 'Falha ao cadastrar biometria', 'error')
        return
      }
      flash('Biometria cadastrada!')
      await load()
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Falha ao cadastrar biometria.', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeletePasskey(id: string) {
    setBusy(true)
    try {
      const res = await securityService.deletePasskey(id)
      if (!res.ok) {
        flash(res.error || 'Falha ao remover', 'error')
        return
      }
      flash('Biometria removida')
      setPasskeys((p) => p.filter((x) => x.id !== id))
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Falha ao remover biometria.', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleRenamePasskey(id: string) {
    const name = renameValue.trim()
    if (!name) return
    setBusy(true)
    try {
      const res = await securityService.renamePasskey(id, name)
      if (!res.ok) {
        flash(res.error || 'Falha ao renomear', 'error')
        return
      }
      flash('Nome atualizado')
      setRenamingId(null)
      await load()
    } catch (error) {
      flash(error instanceof Error ? error.message : 'Falha ao renomear biometria.', 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center"
          onClick={onClose}
        >
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 40, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 28 }}
            className="w-full max-w-md rounded-t-2xl bg-card p-4 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between px-1">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-500">
                  <ShieldCheck size={16} />
                </div>
                <div>
                  <p className="text-sm font-bold text-fg">{showPasswordForm ? 'Alterar senha' : 'Segurança'}</p>
                  <p className="text-[10px] text-fg-dim">{showPasswordForm ? 'Atualize sua senha com segurança' : 'Senha e biometria para entrar'}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 items-center justify-center rounded-xl text-fg-dim transition-colors hover:bg-input hover:text-fg"
              >
                <X size={16} />
              </button>
            </div>

            <div className="max-h-[70vh] space-y-4 overflow-y-auto px-1">
              {feedback && (
                <div className={`rounded-xl p-3 text-xs font-medium ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-red-500/10 text-red-600 dark:text-red-400'
                }`}>
                  {feedback.message}
                </div>
              )}

              {passwordChangeSuccess ? (
                <section role="status" aria-live="polite" className="flex flex-col items-center px-3 py-8 text-center">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-500">
                    <CheckCircle2 size={34} strokeWidth={2.2} />
                  </div>
                  <h3 className="text-base font-bold text-fg">Senha alterada com sucesso!</h3>
                  <p className="mt-2 max-w-xs text-xs leading-relaxed text-fg-muted">
                    Sua nova senha já está ativa. Use-a no próximo acesso ao LabHub.
                  </p>
                  <button
                    type="button"
                    onClick={() => setPasswordChangeSuccess(false)}
                    className="mt-6 min-h-11 w-full rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-white"
                  >
                    Concluir
                  </button>
                </section>
              ) : showPasswordForm ? (
                <section aria-label="Formulário de alteração de senha" className="space-y-3">
                  <p className="text-xs leading-relaxed text-fg-muted">
                    Informe sua senha atual e escolha uma nova senha para continuar.
                  </p>
                  {[
                    { key: 'current', label: 'Senha atual', value: currentPassword, set: setCurrentPassword, auto: 'current-password' },
                    { key: 'new', label: 'Nova senha', value: newPassword, set: setNewPassword, auto: 'new-password' },
                    { key: 'confirm', label: 'Confirmar nova senha', value: confirmPassword, set: setConfirmPassword, auto: 'new-password' },
                  ].map((field) => (
                    <label key={field.key} className="block">
                      <span className="mb-1 block text-[11px] font-medium text-fg-muted">{field.label}</span>
                      <span className="relative block">
                        <input
                          aria-label={field.label}
                          type={visiblePasswordFields[field.key] ? 'text' : 'password'}
                          autoComplete={field.auto}
                          value={field.value}
                          onChange={(event) => field.set(event.target.value)}
                          disabled={passwordBusy}
                          className="min-h-11 w-full rounded-xl border border-line bg-card px-3 pr-12 text-sm text-fg outline-none focus:border-blue-500 disabled:opacity-60"
                        />
                        <button
                          type="button"
                          aria-label={visiblePasswordFields[field.key] ? `Ocultar ${field.label.toLowerCase()}` : `Mostrar ${field.label.toLowerCase()}`}
                          aria-pressed={!!visiblePasswordFields[field.key]}
                          onClick={() => setVisiblePasswordFields((state) => ({ ...state, [field.key]: !state[field.key] }))}
                          className="absolute inset-y-0 right-2 flex w-9 items-center justify-center text-fg-muted hover:text-fg"
                        >
                          {visiblePasswordFields[field.key] ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </span>
                    </label>
                  ))}
                  <p className="text-[10px] leading-relaxed text-fg-dim">
                    Mínimo de 8 caracteres, incluindo uma letra maiúscula, uma minúscula, um número e um caractere especial.
                  </p>
                  <button type="button" onClick={handleChangePassword} disabled={passwordBusy} className="min-h-11 w-full rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-white disabled:opacity-60">
                    {passwordBusy ? 'Alterando…' : 'Confirmar nova senha'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentPassword('')
                      setNewPassword('')
                      setConfirmPassword('')
                      setVisiblePasswordFields({})
                      setShowPasswordForm(false)
                      setFeedback(null)
                    }}
                    disabled={passwordBusy}
                    className="min-h-10 w-full rounded-xl border border-line px-4 text-sm font-medium text-fg-muted disabled:opacity-60"
                  >
                    Cancelar
                  </button>
                </section>
              ) : (
                <>
                  {passwordChangeRequired && (
                    <div role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                      Sua conta ainda está usando uma senha temporária. Altere-a abaixo; este aviso só desaparece após a confirmação do Supabase.
                    </div>
                  )}
                  <div className="rounded-xl border border-line bg-surface p-4">
                    <div className="mb-3 flex items-center gap-2">
                      <KeyRound size={15} className="text-blue-500" />
                      <div>
                        <p className="text-sm font-semibold text-fg">Alterar senha</p>
                        <p className="text-[10px] text-fg-dim">Atualize a senha da sua conta</p>
                      </div>
                    </div>
                    <div className="space-y-3">
                      <p className="text-xs text-fg-muted">
                        {passwordChangeRequired
                          ? 'Sua senha temporária precisa ser substituída por uma senha pessoal.'
                          : 'Deseja alterar sua senha?'}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setFeedback(null)
                          setShowPasswordForm(true)
                        }}
                        className="min-h-11 w-full rounded-xl bg-[var(--accent-strong)] px-4 text-sm font-semibold text-white"
                      >
                        Alterar senha
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-line bg-surface p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <div>
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-fg">
                          <Fingerprint size={14} className="text-blue-500" />
                          Biometria para login
                        </p>
                        <p className="text-[10px] text-fg-dim">Entre no app sem digitar a senha</p>
                      </div>
                      <button
                        type="button"
                        onClick={handleRegisterPasskey}
                        disabled={busy || !canPasskey}
                        className="flex items-center gap-1 rounded-xl bg-blue-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-400 disabled:opacity-50"
                      >
                        <Plus size={13} />
                        Cadastrar
                      </button>
                    </div>
                    {!canPasskey && (
                      <p className="text-[10px] text-fg-dim">Este ambiente não oferece WebAuthn em contexto seguro. Abra o LabHub por HTTPS ou em localhost.</p>
                    )}
                    {passkeyError && (
                      <p role="alert" className="mb-2 rounded-lg bg-red-500/10 p-2 text-[10px] text-red-500">
                        Não foi possível consultar as Passkeys: {passkeyError}
                      </p>
                    )}
                    <div className="space-y-1.5">
                      {passkeysLoading && <p className="py-2 text-center text-[10px] text-fg-dim">Verificando Passkeys…</p>}
                      {passkeys.map((p) => (
                        <div key={p.id} className="flex items-center gap-2 rounded-xl border border-line bg-card px-3 py-2">
                          {renamingId === p.id ? (
                            <>
                              <input type="text" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} autoFocus className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs text-fg focus:border-blue-500 focus:outline-none" />
                              <button type="button" onClick={() => handleRenamePasskey(p.id)} disabled={busy} className="rounded-lg bg-blue-500 px-2 py-1 text-[10px] font-semibold text-white disabled:opacity-50">OK</button>
                            </>
                          ) : (
                            <>
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-500/10 text-blue-500"><Fingerprint size={14} /></div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-xs font-medium text-fg">{p.friendlyName}</p>
                                <p className="text-[10px] text-fg-dim">
                                  {new Date(p.createdAt).toLocaleDateString('pt-BR')}
                                  {p.lastUsedAt ? ` · último uso ${new Date(p.lastUsedAt).toLocaleDateString('pt-BR')}` : ''}
                                </p>
                              </div>
                              <button type="button" title="Renomear" onClick={() => { setRenamingId(p.id); setRenameValue(p.friendlyName) }} className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-input hover:text-fg"><Pencil size={13} /></button>
                              <button type="button" title="Remover" onClick={() => handleDeletePasskey(p.id)} disabled={busy} className="flex h-7 w-7 items-center justify-center rounded-lg text-fg-muted transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"><Trash2 size={13} /></button>
                            </>
                          )}
                        </div>
                      ))}
                      {!passkeysLoading && !passkeyError && passkeys.length === 0 && (
                        <p className="py-2 text-center text-[10px] text-fg-dim">Nenhuma Passkey cadastrada nesta conta.</p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
