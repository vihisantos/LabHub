/**
 * Local, aggregate instrumentation for Performance 2.0.
 * No identifiers, ticket contents, URLs or persistent storage.
 * Payload bytes are UTF-8 estimates before transport compression/headers.
 * Counters reset on reload; these are client observations, not provider billing.
 */
type Outcome = 'revisionUnchanged' | 'revisionChanged' | 'revisionUnavailable' | 'periodicFull' | 'fullSuccess' | 'fullFailure'
type RealtimeEvent = 'INSERT' | 'UPDATE' | 'DELETE'
type SyncSignal =
  | 'realtimeConnected' | 'realtimeDisconnects' | 'realtimeFailures'
  | 'broadcastConnected' | 'broadcastInvalidations' | 'broadcastFailures'
  | 'workerFallbacks'

const counts: Record<Outcome, number> = {
  revisionUnchanged: 0, revisionChanged: 0, revisionUnavailable: 0,
  periodicFull: 0, fullSuccess: 0, fullFailure: 0,
}
const realtimeEvents: Record<RealtimeEvent, number> = { INSERT: 0, UPDATE: 0, DELETE: 0 }
const syncSignals: Record<SyncSignal, number> = {
  realtimeConnected: 0, realtimeDisconnects: 0, realtimeFailures: 0,
  broadcastConnected: 0, broadcastInvalidations: 0, broadcastFailures: 0,
  workerFallbacks: 0,
}
const startedAt = Date.now()
let totalFullMs = 0
let requestCount = 0
let requestFailures = 0
let requestDurationMs = 0
let requestPayloadSentBytes = 0
let requestPayloadReceivedBytes = 0
const requestMethods: Record<string, number> = {}

export function recordTicketSync(outcome: Outcome, durationMs = 0): void {
  counts[outcome]++
  if (outcome === 'fullSuccess' || outcome === 'fullFailure') totalFullMs += Math.max(0, durationMs)
}

export function recordTicketRequest(method: string, durationMs: number, sentBytes: number, receivedBytes: number, failed: boolean): void {
  requestCount++
  if (failed) requestFailures++
  requestDurationMs += Math.max(0, durationMs)
  requestPayloadSentBytes += Math.max(0, sentBytes)
  requestPayloadReceivedBytes += Math.max(0, receivedBytes)
  const normalizedMethod = method.toUpperCase()
  requestMethods[normalizedMethod] = (requestMethods[normalizedMethod] ?? 0) + 1
}

export function recordTicketRealtimeEvent(event: RealtimeEvent): void {
  realtimeEvents[event]++
}

export function recordTicketSyncSignal(signal: SyncSignal): void {
  syncSignals[signal]++
}

export function getTicketSyncMetrics() {
  const fullAttempts = counts.fullSuccess + counts.fullFailure
  return {
    startedAt, ...counts, fullAttempts,
    meanFullMs: fullAttempts ? totalFullMs / fullAttempts : null,
    watchdogFullPullsAvoided: counts.revisionUnchanged,
    requests: requestCount, requestFailures,
    meanRequestMs: requestCount ? requestDurationMs / requestCount : null,
    requestPayloadSentBytes, requestPayloadReceivedBytes,
    requestMethods: { ...requestMethods },
    realtimeEvents: { ...realtimeEvents },
    syncSignals: { ...syncSignals },
  }
}
