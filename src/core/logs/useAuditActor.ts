import { useEffect, useState } from 'react'
import { resolveAuditActor, type ResolvedAuditActor } from './auditActorService'

interface AuditActorState {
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
  const [state, setState] = useState<AuditActorState>({
    actor: null,
    resolving: false,
    notFound: false,
  })

  useEffect(() => {
    let cancelled = false
    if (!username) {
      setState({ actor: null, resolving: false, notFound: false })
      return
    }

    setState({ actor: null, resolving: true, notFound: false })
    void resolveAuditActor(username)
      .then((actor) => {
        if (cancelled) return
        setState({ actor, resolving: false, notFound: actor === null })
      })
      .catch(() => {
        if (cancelled) return
        setState({ actor: null, resolving: false, notFound: true })
      })
    return () => {
      cancelled = true
    }
  }, [username])

  return state
}
