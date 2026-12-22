import { Routes, Route } from 'react-router-dom'
import { ReservaLabLayout } from './layouts/ReservaLabLayout'
import { DashboardView } from './pages/Dashboard'
import { ReservasView } from './pages/Reservas'
import { TabletsView } from './pages/Tablets'
import { AgendaView } from './pages/Agenda'

export function ReservaLabApp() {
  return (
    <Routes>
      <Route element={<ReservaLabLayout />}>
        <Route index element={<ReservasView />} />
        <Route path="dashboard" element={<DashboardView />} />
        <Route path="tablets" element={<TabletsView />} />
        <Route path="agenda" element={<AgendaView />} />
      </Route>
    </Routes>
  )
}
