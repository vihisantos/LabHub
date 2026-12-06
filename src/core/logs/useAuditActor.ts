import { useEffect, useState } from 'react'
import { resolveAuditActor, type ResolvedAuditActor } from './auditActorService'

interface AuditActorState {
  username: string | null
  actor: ResolvedAuditActor | null
  resolving: boolean
  /** `@username` informado, mas não resolvido de forma inequívoca. */
  notFound: boolean
}

/**
 * Resolve o `@username` da busca antes de qualquer resultado ser exibido.
 * Enquanto resolvendo (ou sem resolução única), o chamador deve tratar o
 * resultado como vazio — nunca como "busca livre".
 */
export function useAuditActor(username: string | null): AuditActorState {
  const normalizedUsername = username?.trim().toLowerCase().replace(/[^a-z0-9.-]/g, '') || null
  const [state, setState] = useState<AuditActorState>({
    username: null,
    actor: null,
    resolving: false,
    notFound: false,
  })

  useEffect(() => {
    let cancelled = false
    if (!normalizedUsername) {
      setState({ username: null, actor: null, resolving: false, notFound: false })
      return
    }

    setState({ username: normalizedUsername, actor: null, resolving: true, notFound: false })
    void resolveAuditActor(normalizedUsername)
      .then((actor) => {
        if (cancelled) return
        setState({ username: normalizedUsername, actor, resolving: false, notFound: actor === null })
      })
      .catch(() => {
        if (cancelled) return
        setState({ username: normalizedUsername, actor: null, resolving: false, notFound: true })
      })
    return () => {
      cancelled = true
    }
  }, [normalizedUsername])

  // Nunca reutiliza a resolução anterior durante a troca rápida de @username.
  if (state.username !== normalizedUsername) {
    return {
      username: normalizedUsername,
      actor: null,
      resolving: normalizedUsername !== null,
      notFound: false,
    }
  }

  return state
}
