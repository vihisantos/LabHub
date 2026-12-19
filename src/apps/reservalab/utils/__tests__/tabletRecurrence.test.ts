import { describe, expect, it } from 'vitest'
import { generateTabletRecurrenceDates, getTabletRecurrenceEndDate } from '../tabletRecurrence'

describe('tablet recurrence', () => {
  it('keeps a weekly reservation on the same weekday for six months', () => {
    const dates = generateTabletRecurrenceDates('2026-12-11', 'weekly')
    expect(dates[0]).toBe('2026-12-11')
    expect(dates.at(-1)).toBe('2027-06-11')
    expect(dates).toHaveLength(27)
    expect(dates.every((date, index) => index === 0 || (new Date(date + 'T12:00:00').getTime() - new Date(dates[index - 1] + 'T12:00:00').getTime()) === 7 * 86400000)).toBe(true)
  })

  it('keeps the same monthly day and skips months without that day', () => {
    expect(generateTabletRecurrenceDates('2027-01-31', 'monthly')).toEqual([
      '2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31',
    ])
  })

  it('includes the initial date and limits the series to six months', () => {
    expect(generateTabletRecurrenceDates('2026-12-11', 'monthly')).toEqual([
      '2026-12-11', '2027-01-11', '2027-02-11', '2027-03-11',
      '2027-04-11', '2027-05-11', '2027-06-11',
    ])
    expect(getTabletRecurrenceEndDate('2027-08-31')).toBe('2028-02-29')
  })

  it('does not expand a one-off reservation', () => {
    expect(generateTabletRecurrenceDates('2026-12-11', 'none')).toEqual(['2026-12-11'])
  })
})
