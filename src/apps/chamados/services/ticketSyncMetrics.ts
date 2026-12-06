/**
 * Local, aggregate instrumentation for Performance 2.0.
 * No identifiers, ticket contents, URLs or persistent storage.
 * Payload bytes are UTF-8 estimates before transport compression/headers.
 * Counters reset on reload; these are client observations, not provider billing.
 */
type Outcome = 'revisionUnchanged' | 'revisionChanged' | 'revisionUnavailable' | 'periodicFull' | 'fullSuccess' | 'fullFailure'
const counts: Record<Outcome, number> = {
  revisionUnchanged: 0,
  revisionChanged: 0,
  revisionUnavailable: 0,
  periodicFull: 0,
  fullSuccess: 0,
  fullFailure: 0,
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
  if (outcome === 'fullSuccess' || outcome === 'fullFailure') {
    totalFullMs += Math.max(0, durationMs)
  }
}

export function recordTicketRequest(
  method: string,
  durationMs: number,
  sentBytes: number,
  receivedBytes: number,
  failed: boolean,
): void {
  requestCount++
  if (failed) requestFailures++
  requestDurationMs += Math.max(0, durationMs)
  requestPayloadSentBytes += Math.max(0, sentBytes)
  requestPayloadReceivedBytes += Math.max(0, receivedBytes)
  const normalizedMethod = method.toUpperCase()
  requestMethods[normalizedMethod] = (requestMethods[normalizedMethod] ?? 0) + 1
}

export function getTicketSyncMetrics() {
  const fullAttempts = counts.fullSuccess + counts.fullFailure
  return {
    startedAt,
    ...counts,
    fullAttempts,
    meanFullMs: fullAttempts ? totalFullMs / fullAttempts : null,
    // Each unchanged check skipped one potential full watchdog pull.
    watchdogFullPullsAvoided: counts.revisionUnchanged,
    requests: requestCount,
    requestFailures,
    meanRequestMs: requestCount ? requestDurationMs / requestCount : null,
    requestPayloadSentBytes,
    requestPayloadReceivedBytes,
    requestMethods: { ...requestMethods },
  }
}
