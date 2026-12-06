import { describe, expect, it, vi } from 'vitest'

describe('ticket sync metrics', () => {
  it('counts skipped pulls and aggregates latency without ticket data', async () => {
    vi.resetModules()
    const { recordTicketSync, getTicketSyncMetrics } = await import('../ticketSyncMetrics')
    recordTicketSync('revisionUnchanged')
    recordTicketSync('revisionChanged')
    recordTicketSync('revisionUnavailable')
    recordTicketSync('periodicFull')
    recordTicketSync('fullSuccess', 100)
    recordTicketSync('fullFailure', 300)
    expect(getTicketSyncMetrics()).toMatchObject({
      watchdogFullPullsAvoided: 1,
      revisionChanged: 1,
      revisionUnavailable: 1,
      periodicFull: 1,
      fullAttempts: 2,
      fullSuccess: 1,
      fullFailure: 1,
      meanFullMs: 200,
    })
  })

  it('aggregates request count, failures, methods, payload estimates and latency', async () => {
    vi.resetModules()
    const { recordTicketRequest, getTicketSyncMetrics } = await import('../ticketSyncMetrics')
    recordTicketRequest('get', 100, 0, 120, false)
    recordTicketRequest('PATCH', 300, 80, 40, true)
    expect(getTicketSyncMetrics()).toMatchObject({
      requests: 2,
      requestFailures: 1,
      meanRequestMs: 200,
      requestPayloadSentBytes: 80,
      requestPayloadReceivedBytes: 160,
      requestMethods: { GET: 1, PATCH: 1 },
    })
  })
  it('aggregates realtime events and sync recovery signals without identifiers', async () => {
    vi.resetModules()
    const { recordTicketRealtimeEvent, recordTicketSyncSignal, getTicketSyncMetrics } = await import('../ticketSyncMetrics')
    recordTicketRealtimeEvent('INSERT')
    recordTicketRealtimeEvent('UPDATE')
    recordTicketRealtimeEvent('DELETE')
    recordTicketSyncSignal('broadcastInvalidations')
    recordTicketSyncSignal('broadcastFailures')
    recordTicketSyncSignal('realtimeConnected')
    recordTicketSyncSignal('realtimeFailures')
    recordTicketSyncSignal('workerFallbacks')
    expect(getTicketSyncMetrics()).toMatchObject({
      realtimeEvents: { INSERT: 1, UPDATE: 1, DELETE: 1 },
      syncSignals: {
        broadcastInvalidations: 1,
        broadcastFailures: 1,
        realtimeConnected: 1,
        realtimeFailures: 1,
        workerFallbacks: 1,
      },
    })
  })

})
