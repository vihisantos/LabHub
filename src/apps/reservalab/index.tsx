import { Routes, Route } from 'react-router-dom'
import { ReservaLabLayout } from './layouts/ReservaLabLayout'
import { DashboardView } from './pages/Dashboard'
import { ReservasView } from './pages/Reservas'
import { TabletsView } from './pages/Tablets'
import { AgendaView } from './pages/Agenda'
import { ReservationRequestsView } from './pages/ReservationRequests'

export function ReservaLabApp() {
  return (
    <Routes>
      <Route element={<ReservaLabLayout />}>
        <Route index element={<AgendaView />} />
        <Route path="dashboard" element={<DashboardView />} />
        <Route path="tablets" element={<TabletsView />} />
        <Route path="reservas" element={<ReservasView />} />
        <Route path="solicitacoes" element={<ReservationRequestsView />} />
      </Route>
    </Routes>
  )
}
