import { AlertTriangle } from 'lucide-react'

export function LabReservationsMaintenanceNotice() {
  return (
    <div
      role="status"
      data-testid="lab-reservations-maintenance"
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.75rem',
        padding: '1rem',
        marginBottom: '1.5rem',
        border: '1px solid rgba(245,158,11,0.35)',
        borderRadius: '0.875rem',
        background: 'rgba(245,158,11,0.08)',
        color: 'var(--text-primary)',
      }}
    >
      <AlertTriangle size={20} color="#d97706" style={{ flexShrink: 0, marginTop: '2px' }} />
      <div>
        <p style={{ fontWeight: 700, fontSize: '0.9rem' }}>Reservas de laboratório temporariamente pausadas</p>
        <p style={{ marginTop: '0.25rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
          Estamos retirando a leitura da planilha e preparando a migração das reservas para o Supabase.
          As reservas de tablets continuam funcionando normalmente.
        </p>
      </div>
    </div>
  )
}
