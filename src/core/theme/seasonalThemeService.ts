import { defaultDb } from '../../lib/supabase'
import {
  resolveActiveSeasonalTheme,
  type SeasonalThemeControl,
  type SeasonalThemeEvent,
  type SeasonalVisualTheme,
} from './seasonalResolver'

export interface SeasonalThemeState {
  events: SeasonalThemeEvent[]
  control: SeasonalThemeControl
  activeTheme: SeasonalVisualTheme | null
  loaded: boolean
}

const DEFAULT_EVENTS: SeasonalThemeEvent[] = [
  {
    id: 'grinchhub',
    label: 'GrinchHub',
    theme_key: 'grinch',
    start_month: 12,
    start_day: 1,
    end_month: 12,
    end_day: 31,
    enabled: true,
  },
]

const DEFAULT_CONTROL: SeasonalThemeControl = {
  mode: 'automatic',
  active_theme_id: null,
}

let state: SeasonalThemeState = {
  events: DEFAULT_EVENTS,
  control: DEFAULT_CONTROL,
  activeTheme: resolveActiveSeasonalTheme(DEFAULT_EVENTS, DEFAULT_CONTROL),
  loaded: false,
}

type Listener = (next: SeasonalThemeState) => void
const listeners = new Set<Listener>()
let refreshSequence = 0

function publish(events: SeasonalThemeEvent[], control: SeasonalThemeControl, loaded: boolean) {
  state = {
    events,
    control,
    activeTheme: resolveActiveSeasonalTheme(events, control),
    loaded,
  }
  listeners.forEach((listener) => listener(state))
}

function recomputeCurrentState(now: Date = new Date(), notify = false): SeasonalThemeState {
  const activeTheme = resolveActiveSeasonalTheme(state.events, state.control, now)
  if (activeTheme !== state.activeTheme) {
    state = { ...state, activeTheme }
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
    return { ...state, events: [...state.events], control: { ...state.control } }
  },

  hasActiveTheme(): boolean {
    return recomputeCurrentState().activeTheme !== null
  },

  subscribe: (listener: Listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },

  async refresh(): Promise<SeasonalThemeState> {
    const requestSequence = ++refreshSequence
    const db = requireDb()
    const [eventsResult, controlResult] = await Promise.all([
      db
        .from('seasonal_theme_events')
        .select('id,label,theme_key,start_month,start_day,end_month,end_day,enabled')
        .order('start_month')
        .order('start_day'),
      db
        .from('seasonal_theme_control')
        .select('mode,active_theme_id')
        .eq('singleton', true)
        .maybeSingle(),
    ])

    if (eventsResult.error) throw eventsResult.error
    if (controlResult.error) throw controlResult.error
    if (!controlResult.data) throw new Error('Configuração global de temas sazonais não encontrada.')
    if (requestSequence !== refreshSequence) return this.getState()

    const events = (eventsResult.data ?? []) as SeasonalThemeEvent[]
    const control = controlResult.data as SeasonalThemeControl
    publish(events, control, true)
    return this.getState()
  },

  async updateControl(control: SeasonalThemeControl): Promise<void> {
    const db = requireDb()
    const { data } = await db.auth.getUser()
    const { data: updated, error } = await db
      .from('seasonal_theme_control')
      .update({
        mode: control.mode,
        active_theme_id: control.mode === 'manual' ? control.active_theme_id : null,
        updated_by: data.user?.id ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('singleton', true)
      .select('singleton')
      .maybeSingle()

    if (error) throw error
    if (!updated) throw new Error('Somente o admin absoluto pode alterar o controle sazonal.')

    const savedControl: SeasonalThemeControl = {
      mode: control.mode,
      active_theme_id: control.mode === 'manual' ? control.active_theme_id : null,
    }
    publish(state.events, savedControl, true)
    await this.refresh().catch((refreshError) => {
      console.warn('[Theme] Controle sazonal salvo, mas a atualização da lista falhou:', refreshError)
    })
  },

  async saveEvent(event: SeasonalThemeEvent): Promise<void> {
    const { data: saved, error } = await requireDb()
      .from('seasonal_theme_events')
      .upsert(
        { ...event, updated_at: new Date().toISOString() },
        { onConflict: 'id' },
      )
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

  /** Recompute at the current São Paulo date without waiting for a network read. */
  recompute(now: Date = new Date()): SeasonalThemeState {
    recomputeCurrentState(now, true)
    return this.getState()
  },
}
