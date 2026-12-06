import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { AppNotification, NotificationFormData } from './types'
import { notificationService, appNotificationFromRow } from './service'
import { authService } from '../auth/service'
import { defaultDb } from '../../lib/supabase'
import { workspaceStore } from '../workspaces/store'
import { notificationAppliesTo } from './visibility'
import { useModuleVisibilities } from '../permissions/useModuleVisibility'
import { appRegistry } from '../../appRegistry'
import type { User } from '../auth/types'
import { recordNotificationSync } from './notificationSyncMetrics'
import { subscribeNotificationInvalidation } from './notificationRealtime'

// ── Date grouping helpers ────────────────────────────────────────────────

function toDateKey(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const item = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  const diff = today.getTime() - item.getTime()
  if (diff < 86_400_000) return 'Hoje'
  if (diff < 86_400_000 * 2) return 'Ontem'
  if (diff < 86_400_000 * 7) return 'Esta semana'
  return 'Anteriores'
}

export type DateGroup = 'Hoje' | 'Ontem' | 'Esta semana' | 'Anteriores'
export const DATE_GROUP_ORDER: DateGroup[] = ['Hoje', 'Ontem', 'Esta semana', 'Anteriores']

export function groupByDate(items: AppNotification[]): Map<DateGroup, AppNotification[]> {
  const map = new Map<DateGroup, AppNotification[]>()
  for (const g of DATE_GROUP_ORDER) map.set(g, [])
  for (const n of items) {
    const key = toDateKey(n.createdAt)
    map.get(key as DateGroup)!.push(n)
  }
  return map
}

// ── Smart grouping: merge same ticket ────────────────────────────────────

export interface SmartGroupedNotification {
  notification: AppNotification
  count: number
  relatedIds: string[]
}

export function smartGroup(items: AppNotification[]): SmartGroupedNotification[] {
  const groups = new Map<string, AppNotification[]>()
  for (const n of items) {
    // Group by ticket id extracted from actionUrl, or fall back to title.
    // `[^/?]+` — ignora query string (ex.: /chamados/tickets/123?sla=near)
    // para que alertas de SLA agrupem com o mesmo chamado.
    const ticketMatch = n.actionUrl?.match(/\/chamados\/tickets\/([^/?]+)/)
    const key = ticketMatch ? `ticket:${ticketMatch[1]}` : `title:${n.title}`
    const arr = groups.get(key) || []
    arr.push(n)
    groups.set(key, arr)
  }
  return Array.from(groups.values()).map((arr) => {
    // Keep newest as primary
    arr.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return {
      notification: arr[0],
      count: arr.length,
      relatedIds: arr.map((n) => n.id),
    }
  })
}

// ── Shared runtime to avoid redundant polling across multiple hook instances ──

type NotifyListener = () => void

const POLL_INTERVAL_MS = 10000
const EVENT_COALESCE_MS = 250
const RECONCILE_INTERVAL_MS = 300_000
const listeners = new Set<NotifyListener>()
let refCount = 0
let intervalId: ReturnType<typeof setInterval> | null = null
let currentUser: User | null = authService.getCurrentUser()
let pollInFlight: Promise<void> | null = null
let cancelledGlobal = false
// Invalida respostas assíncronas iniciadas sob outra sessão/identidade.
let authGeneration = 0
let eventTimer: ReturnType<typeof setTimeout> | null = null
let refreshAfterFlight = false
let lastAttemptAt = 0
let lastSuccessAt = 0
let realtimeConnected = false
let disposeRealtime: (() => void) | null = null

let version = 0

function notifyListeners() {
  version++
  for (const l of listeners) l()
}

type NotificationCursor = { created_at: string; id: string }
type RefreshMode = 'snapshot' | 'incremental'

let notificationCursor: NotificationCursor | null = null
let refreshAfterFlightMode: RefreshMode | null = null
let queuedRefreshMode: RefreshMode = 'snapshot'

function mergeRefreshMode(current: RefreshMode | null, next: RefreshMode): RefreshMode {
  return current === 'snapshot' || next === 'snapshot' ? 'snapshot' : 'incremental'
}

function isNotificationCursor(value: unknown): value is NotificationCursor {
  if (!value || typeof value !== 'object') return false
  const cursor = value as Record<string, unknown>
  return typeof cursor.created_at === 'string' && cursor.created_at.length > 0
    && typeof cursor.id === 'string' && cursor.id.length > 0
}

async function pollRemoteOnce(
  reason: 'poll' | 'event' = 'poll',
  requestedMode: RefreshMode = 'snapshot',
): Promise<void> {
  if (pollInFlight) return pollInFlight
  if (cancelledGlobal || !currentUser) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return

  const generation = authGeneration
  const accountId = currentUser.id
  const ownsCache = () => !cancelledGlobal && generation === authGeneration
    && currentUser?.id === accountId && authService.getCurrentUser()?.id === accountId
  const run = (async () => {
    try {
      if (!defaultDb) return
      const { data, error } = await defaultDb.auth.getSession()
      const token = data.session?.access_token
      if (error || !token || data.session?.user?.id !== accountId || !ownsCache()) {
        if (ownsCache()) lastSuccessAt = 0
        return
      }

      // Sem cursor válido, sempre começa por um snapshot completo.
      let mode: RefreshMode = requestedMode === 'incremental' && notificationCursor
        ? 'incremental'
        : 'snapshot'
      let cursor = mode === 'incremental' ? notificationCursor : null
      let changed = false
      let pages = 0
      let hasMore = false

      do {
        const url = mode === 'incremental' && cursor
          ? `/api/app-notifications?after_created_at=${encodeURIComponent(cursor.created_at)}&after_id=${encodeURIComponent(cursor.id)}`
          : '/api/app-notifications'
        lastAttemptAt = Date.now()
        recordNotificationSync(reason)
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        })
        if (!ownsCache()) return
        if (!res.ok) {
          lastSuccessAt = 0
          recordNotificationSync('failure')
          return
        }
        const payload = await res.json()
        if (!ownsCache()) return
        if (!Array.isArray(payload?.notifications)) {
          lastSuccessAt = 0
          recordNotificationSync('failure')
          return
        }
        const rows = payload.notifications as Record<string, unknown>[]
        if (rows.some(row => !row || typeof row.id !== 'string' || !row.id)) {
          lastSuccessAt = 0
          recordNotificationSync('failure')
          return
        }

        // Somente snapshots completos podem reconciliar a janela periódica.
        if (mode === 'snapshot' && payload.periodic_window === true) {
          changed = notificationService.reconcilePeriodic(
            new Set(rows.map(row => String(row.id))),
          ) || changed
        }
        for (const row of rows) {
          if (!ownsCache()) return
          if (notificationService.ingestRemote(appNotificationFromRow(row))) changed = true
        }

        const responseCursor = isNotificationCursor(payload.cursor) ? payload.cursor : null
        if (mode === 'snapshot') {
          cursor = responseCursor
          if (!cursor && rows.length) {
            const newest = [...rows].sort((left, right) => {
              const timeOrder = String(right.created_at ?? '').localeCompare(String(left.created_at ?? ''))
              return timeOrder || String(right.id).localeCompare(String(left.id))
            })[0]
            if (typeof newest.created_at === 'string') {
              cursor = { created_at: newest.created_at, id: String(newest.id) }
            }
          }
          hasMore = false
          break
        }

        hasMore = payload.has_more === true
        if (responseCursor) {
          if (cursor && responseCursor.created_at === cursor.created_at
            && responseCursor.id === cursor.id && hasMore) {
            lastSuccessAt = 0
            recordNotificationSync('failure')
            return
          }
          cursor = responseCursor
        } else if (hasMore) {
          lastSuccessAt = 0
          recordNotificationSync('failure')
          return
        }
        pages++
        if (hasMore && pages < 10) continue
        if (hasMore && cursor) {
          refreshAfterFlightMode = mergeRefreshMode(refreshAfterFlightMode, 'incremental')
        }
        break
      } while (hasMore && pages < 10 && ownsCache())

      if (!ownsCache()) return
      notificationCursor = cursor
      lastSuccessAt = Date.now()
      recordNotificationSync('success')
      if (changed) notifyListeners()
    } catch {
      if (!cancelledGlobal && generation === authGeneration) {
        lastSuccessAt = 0
        recordNotificationSync('failure')
      }
      // falha de rede não afeta o sino
    }
  })()

  pollInFlight = run
  try {
    await run
  } finally {
    if (pollInFlight === run) {
      pollInFlight = null
      const nextMode = refreshAfterFlightMode
      refreshAfterFlightMode = null
      if (nextMode && generation === authGeneration && !cancelledGlobal) {
        requestNotificationRefresh(nextMode)
      }
    }
  }
}

function tick() {
  if (realtimeConnected && lastSuccessAt && Date.now() - lastSuccessAt < RECONCILE_INTERVAL_MS) {
    recordNotificationSync('avoidedPoll')
    return
  }
  // Desconectado: snapshot de recuperação a cada 10s. Conectado: snapshot de
  // reconciliação a cada 5min, mesmo que os eventos tenham sido recebidos.
  void pollRemoteOnce('poll', 'snapshot')
}

/** Invalidation is a hint only; content always comes from the authenticated API. */
export function requestNotificationRefresh(mode: RefreshMode = 'snapshot') {
  if (cancelledGlobal || refCount === 0 || !currentUser || !navigator.onLine) return
  if (pollInFlight) {
    refreshAfterFlightMode = mergeRefreshMode(refreshAfterFlightMode, mode)
    recordNotificationSync('coalesced')
    return
  }
  if (eventTimer !== null) {
    queuedRefreshMode = mergeRefreshMode(queuedRefreshMode, mode)
    recordNotificationSync('coalesced')
    return
  }
  const generation = authGeneration
  queuedRefreshMode = mode
  eventTimer = setTimeout(() => {
    eventTimer = null
    const nextMode = queuedRefreshMode
    queuedRefreshMode = 'incremental'
    if (generation !== authGeneration || cancelledGlobal) return
    if (pollInFlight) {
      refreshAfterFlightMode = mergeRefreshMode(refreshAfterFlightMode, nextMode)
      return
    }
    void pollRemoteOnce(nextMode === 'incremental' ? 'event' : 'poll', nextMode)
  }, EVENT_COALESCE_MS)
}

function onServiceWorkerMessage(event: MessageEvent) {
  if (event.data?.type === 'labhub:notifications-changed') requestNotificationRefresh('incremental')
}

function onOnline() {
  requestNotificationRefresh('snapshot')
}

function onVisible() {
  if (document.visibilityState === 'visible' && Date.now() - lastAttemptAt >= POLL_INTERVAL_MS) {
    requestNotificationRefresh()
  }
}

function stopRealtime() {
  disposeRealtime?.()
  disposeRealtime = null
  realtimeConnected = false
}

function startRealtime() {
  stopRealtime()
  if (!currentUser || currentUser.status !== 'active' || cancelledGlobal) return
  const generation = authGeneration
  disposeRealtime = subscribeNotificationInvalidation(currentUser.id, () => {
    if (generation === authGeneration && !cancelledGlobal) requestNotificationRefresh('incremental')
  }, connected => {
    if (generation !== authGeneration || cancelledGlobal) return
    const wasConnected = realtimeConnected
    realtimeConnected = connected
    // On subscription/reconnection, reconcile the gap before reducing polling.
    if (connected || wasConnected) requestNotificationRefresh()
  })
}

function clearEventState() {
  if (eventTimer !== null) clearTimeout(eventTimer)
  eventTimer = null
  refreshAfterFlightMode = null
  queuedRefreshMode = 'snapshot'
  notificationCursor = null
  lastAttemptAt = 0
  lastSuccessAt = 0
}

function startGlobal() {
  if (intervalId !== null) return
  cancelledGlobal = false
  // Initial poll
  void pollRemoteOnce()
  startRealtime()
  intervalId = setInterval(tick, POLL_INTERVAL_MS)
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  navigator.serviceWorker?.addEventListener('message', onServiceWorkerMessage)
}

function stopGlobal() {
  cancelledGlobal = true
  authGeneration++
  pollInFlight = null
  clearEventState()
  stopRealtime()
  window.removeEventListener('online', onOnline)
  document.removeEventListener('visibilitychange', onVisible)
  navigator.serviceWorker?.removeEventListener('message', onServiceWorkerMessage)
  if (intervalId !== null) {
    clearInterval(intervalId)
    intervalId = null
  }
}

function subscribe(listener: NotifyListener) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getSnapshot = () => version

// Keep user in sync
authService.onAuthChange((u) => {
  const sameIdentity = currentUser?.id === u?.id && currentUser?.status === u?.status
  currentUser = u
  if (sameIdentity) return
  authGeneration++
  clearEventState()
  // Libera o single-flight antigo: uma sessão nova não deve esperar a resposta
  // pendente da sessão anterior. A resposta antiga será descartada pela geração.
  pollInFlight = null
  // Logout invalidates the previous subscription as well as pending responses.
  stopRealtime()
  if (u && refCount > 0) {
    void pollRemoteOnce()
    startRealtime()
  }
  notifyListeners()
})

/**
 * Apenas para testes: reseta o runtime compartilhado do polling.
 */
export function __resetNotificationsPollingForTests() {
  stopGlobal()
  listeners.clear()
  refCount = 0
  currentUser = null
  authGeneration++
  pollInFlight = null
  cancelledGlobal = true
  version = 0
}

export function useNotifications() {
  const [user, setUser] = useState<User | null>(() => currentUser ?? authService.getCurrentUser())
  const [storeVersion, setStoreVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  const sharedVersion = useSyncExternalStore(subscribe, getSnapshot)

  const load = useCallback((silent = false) => {
    if (!silent) setLoading(true)
    setStoreVersion(v => v + 1)
    if (!silent) setLoading(false)
  }, [])

  useEffect(() => {
    load()
    // Reload silencioso periódico — reflete notificações vindas do sync/local changes
    const timer = setInterval(() => load(true), POLL_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [load])

  // Recarrega o estado local quando o poll compartilhado insere notificações novas.
  useEffect(() => {
    if (sharedVersion > 0) load(true)
  }, [sharedVersion, load])

  // Polling do servidor compartilhado: UMA execução por app/aba, não uma por
  // instância do hook. Sem isso, cada componente que usa o sino (até ~10)
  // disparava seu próprio GET /api/app-notifications a cada 10 s.
  useEffect(() => {
    refCount++
    if (refCount === 1) {
      currentUser = authService.getCurrentUser()
      startGlobal()
    }
    return () => {
      refCount = Math.max(0, refCount - 1)
      if (refCount === 0) stopGlobal()
    }
  }, [])

  // Segue o usuário logado e o workspace ativo para re-aplicar o filtro
  useEffect(() => {
    const unsubAuth = authService.onAuthChange((u) => setUser(u))
    const unsubWs = workspaceStore.subscribe(() => setStoreVersion((v) => v + 1))
    return () => {
      unsubAuth()
      unsubWs()
    }
  }, [])

  void storeVersion

  // RBAC 2.0 (F2-D-L): a visibilidade de módulo vem da nova fonte, resolvida UMA
  // vez por render e injetada no filtro puro. O parâmetro é obrigatório, então
  // não há caminho de volta para `Role.appAccess`/`profiles.app_access`.
  const { isVisible } = useModuleVisibilities(
    appRegistry.map((app) => app.id),
    { ignoreDisabledApps: true },
  )
  // Read the current identity's cache on every render, never retain another
  // account's notification array in component state during auth transitions.
  const sessionUser = authService.getCurrentUser()
  const visibleNotifications = sessionUser && user?.id === sessionUser.id
    ? notificationService.getAll().filter(n => notificationAppliesTo(n, sessionUser, isVisible)).slice(0, 50)
    : []
  const unreadCount = visibleNotifications.filter((n) => !n.read).length

  const create = useCallback((data: NotificationFormData) => {
    const notification = notificationService.create(data)
    notifyListeners()
    return notification
  }, [])

  const markAsRead = useCallback((id: string) => {
    notificationService.markAsRead(id)
    notifyListeners()
  }, [])

  const markAllAsRead = useCallback(() => {
    notificationService.markAllAsRead()
    notifyListeners()
  }, [])

  const remove = useCallback((id: string) => {
    notificationService.remove(id)
    notifyListeners()
  }, [])

  const clearAll = useCallback(() => {
    notificationService.clearAll()
    notifyListeners()
  }, [])

  const snooze = useCallback((id: string, hours: number) => {
    notificationService.snooze(id, hours)
    notifyListeners()
  }, [])

  return {
    notifications: visibleNotifications,
    unreadCount,
    loading,
    create,
    markAsRead,
    markAllAsRead,
    remove,
    clearAll,
    snooze,
    reload: load,
  }
}
