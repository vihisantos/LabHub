import { defaultDb } from '../../lib/supabase'
import {
  resolveActiveSeasonalEvent,
  type SeasonalThemeEvent,
  type SeasonalVisualTheme,
} from './seasonalResolver'

export interface SeasonalThemeState {
  events: SeasonalThemeEvent[]
  activeEvent: SeasonalThemeEvent | null
  activeTheme: SeasonalVisualTheme | null
  loaded: boolean
}

const DEFAULT_EVENTS: SeasonalThemeEvent[] = [
  {
    id: 'grinchhub', label: 'GrinchHub', theme_key: 'grinch',
    start_month: 12, start_day: 1, end_month: 12, end_day: 26,
    enabled: true, lock_message: null,
  },
  {
    id: 'anono', label: 'Ano Novo', theme_key: 'anono',
    start_month: 12, start_day: 27, end_month: 1, end_day: 10,
    enabled: true, lock_message: 'O ANO NOVO TOMOU CONTA',
  },
  {
    id: 'halloween', label: 'Halloween', theme_key: 'halloween',
    start_month: 10, start_day: 25, end_month: 10, end_day: 31,
    enabled: true, lock_message: 'DOCES OU TRAVESSURAS',
  },
]

let state: SeasonalThemeState = {
  events: DEFAULT_EVENTS,
  activeEvent: DEFAULT_EVENTS[1],
  activeTheme: 'anono',
  loaded: false,
}

type Listener = (next: SeasonalThemeState) => void
const listeners = new Set<Listener>()
let refreshSequence = 0

function publish(events: SeasonalThemeEvent[], loaded: boolean) {
  const activeEvent = events.find((event) => event.theme_key === 'anono') ?? resolveActiveSeasonalEvent(events)
  state = { events, activeEvent, activeTheme: 'anono', loaded }
  listeners.forEach((listener) => listener(state))
}

function recomputeCurrentState(now: Date = new Date(), notify = false): SeasonalThemeState {
  const activeEvent = state.events.find((event) => event.theme_key === 'anono') ?? resolveActiveSeasonalEvent(state.events, now)
  if (activeEvent?.id !== state.activeEvent?.id) {
    state = { ...state, activeEvent, activeTheme: activeEvent?.theme_key ?? null }
    if (notify) listeners.forEach((listener) => listener(state))
  }
  return state
}

function requireDb() {
  if (!defaultDb) throw new Error('Supabase não configurado.')
  return defaultDb
}

export const seasonalThemeService = {
  getState: (): SeasonalThemeState => {
    recomputeCurrentState()
    return { ...state, events: [...state.events], activeEvent: state.activeEvent ? { ...state.activeEvent } : null }
  },
  hasActiveTheme: (): boolean => recomputeCurrentState().activeTheme !== null,
  subscribe: (listener: Listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  async refresh(): Promise<SeasonalThemeState> {
    const requestSequence = ++refreshSequence
    const { data, error } = await requireDb()
      .from('seasonal_theme_events')
      .select('id,label,theme_key,start_month,start_day,end_month,end_day,enabled,lock_message')
      .order('start_month')
      .order('start_day')
    if (error) throw error
    if (requestSequence !== refreshSequence) return this.getState()
    publish((data ?? []) as SeasonalThemeEvent[], true)
    return this.getState()
  },
  /** Administra o cadastro/calendário; nunca liga ou desliga um evento fora das datas. */
  async saveEvent(event: SeasonalThemeEvent): Promise<void> {
    const { data: saved, error } = await requireDb()
      .from('seasonal_theme_events')
      .upsert({ ...event, updated_at: new Date().toISOString() }, { onConflict: 'id' })
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!saved) throw new Error('Somente o admin absoluto pode alterar o calendário sazonal.')
    await this.refresh()
  },
  async deleteEvent(eventId: string): Promise<void> {
    const { data: deleted, error } = await requireDb()
      .from('seasonal_theme_events')
      .delete()
      .eq('id', eventId)
      .select('id')
      .maybeSingle()
    if (error) throw error
    if (!deleted) throw new Error('Somente o admin absoluto pode alterar o calendário sazonal.')
    await this.refresh()
  },
  recompute(now: Date = new Date()): SeasonalThemeState {
    recomputeCurrentState(now, true)
    return this.getState()
  },
}
