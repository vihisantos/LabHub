import { describe, expect, it } from 'vitest'
import type { ChamadosReport } from '../../../../apps/chamados/types/report'
import { aggregateCoordinatorFeedback } from '../CoordinatorFeedbackPanel'
import { campusPhotoFor } from '../campusPhoto'

function report(over: Partial<ChamadosReport>): ChamadosReport {
  return {
    total: 0,
    period: { from: '', to: '' },
    byStatus: {},
    byPriority: {},
    byCategory: {},
    byArea: {},
    byRoom: [],
    byTechnician: [],
    avgResolutionHours: null,
    feedback: { count: 0, average: null },
    ...over,
  }
}

describe('aggregateCoordinatorFeedback', () => {
  it('agrega média ponderada, distribuição, comentários e ranking sem duplicar review', () => {
    const summary = aggregateCoordinatorFeedback([
      {
        unitName: 'Anhembi Mooca',
        report: report({
          feedback: { count: 2, average: 4, byRating: { '5': 1, '3': 1 } },
          byTechnician: [{
            name: 'Marina', open: 0, resolved: 2, total: 2, avgResolutionHours: 1,
            rating: 4, ratingCount: 2,
            reviews: [{ rating: 3, comment: 'Demorou', ticketNumber: 10, feedbackAt: '2027-01-01T10:00:00Z' }],
          }],
          tickets: [{
            id: 't1', ticketNumber: 10, status: 'resolvido', category: '', area: '', roomName: '',
            technician: 'Marina', createdAt: '', resolvedAt: null, rating: 3, comment: 'Demorou',
            feedbackAt: '2027-01-01T10:00:00Z', resolutionMinutes: 60, serviceMinutes: null,
            timeToAssignedMinutes: null,
          }],
        }),
      },
      {
        unitName: 'Anhembi Piracicaba',
        report: report({
          feedback: { count: 1, average: 2, byRating: { '2': 1 } },
          byTechnician: [{
            name: 'Marina', open: 0, resolved: 1, total: 1, avgResolutionHours: 2,
            rating: 2, ratingCount: 1, reviews: [],
          }],
        }),
      },
    ])

    expect(summary.count).toBe(3)
    expect(summary.average).toBeCloseTo(10 / 3)
    expect(summary.byRating).toEqual({ 1: 0, 2: 1, 3: 1, 4: 0, 5: 1 })
    expect(summary.reviews).toHaveLength(1)
    expect(summary.ranking[0]).toMatchObject({ name: 'Marina', resolved: 3, ratingCount: 3 })
    expect(summary.ranking[0].rating).toBeCloseTo(10 / 3)
  })
})

describe('campusPhotoFor', () => {
  it('reaproveita as fotos do formulário público pelo nome da unidade', () => {
    expect(campusPhotoFor('Anhembi Mooca')).toContain('mooca')
    expect(campusPhotoFor('Anhembi São José')).toContain('sjc')
    expect(campusPhotoFor('Anhembi Piracicaba')).toContain('piracicaba')
    expect(campusPhotoFor('Campus Desconhecido')).toBeUndefined()
  })
})
