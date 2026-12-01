import { Suspense, lazy, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { Spinner } from './components/ui'
import Home from './pages/Home'
import Booking from './pages/Booking'
import BookingDone from './pages/BookingDone'

// Las páginas que el cliente no necesita al entrar se descargan solo cuando se abren
const Login = lazy(() => import('./pages/Login'))
const Account = lazy(() => import('./pages/Account'))
const Profile = lazy(() => import('./pages/Profile'))
const Card = lazy(() => import('./pages/Card'))
const Display = lazy(() => import('./pages/Display'))
const Mark = lazy(() => import('./pages/Mark'))
const QueueJoin = lazy(() => import('./pages/Queue').then((m) => ({ default: m.QueueJoin })))
const QueueStatus = lazy(() => import('./pages/Queue').then((m) => ({ default: m.QueueStatus })))
const StaffLayout = lazy(() => import('./pages/staff/StaffLayout'))
const Agenda = lazy(() => import('./pages/staff/Agenda'))
const Dashboard = lazy(() => import('./pages/staff/Dashboard'))
const Caja = lazy(() => import('./pages/staff/Caja'))
const Clients = lazy(() => import('./pages/staff/Clients'))
const Income = lazy(() => import('./pages/staff/Income'))
const More = lazy(() => import('./pages/staff/More'))
const Team = lazy(() => import('./pages/staff/Team'))
const Business = lazy(() => import('./pages/staff/Business'))
const Inventory = lazy(() => import('./pages/staff/Inventory'))
const Attendance = lazy(() => import('./pages/staff/Attendance'))
const Gallery = lazy(() => import('./pages/staff/Gallery'))

function AdminOnly({ children }: { children: ReactNode }) {
  const { isAdmin, loading } = useAuth()
  if (loading) return null
  return isAdmin ? <>{children}</> : <Navigate to="/app" replace />
}

export default function App() {
  return (
    <Suspense fallback={<div className="page"><Spinner rows={3} /></div>}>
    <Routes>
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<Login />} />
      <Route path="/reservar" element={<Booking />} />
      <Route path="/reserva/:id" element={<BookingDone />} />
      <Route path="/fila" element={<QueueJoin />} />
      <Route path="/fila/:id" element={<QueueStatus />} />
      <Route path="/pantalla" element={<Display />} />
      <Route path="/marcar" element={<Mark />} />
      <Route path="/tarjeta/:token" element={<Card />} />
      <Route path="/cuenta" element={<Account />} />
      <Route path="/perfil" element={<Profile />} />
      <Route path="/app" element={<StaffLayout />}>
        <Route index element={<Agenda />} />
        <Route path="panel" element={<AdminOnly><Dashboard /></AdminOnly>} />
        <Route path="clientes" element={<Clients />} />
        <Route path="caja" element={<Caja />} />
        <Route path="pagos" element={<Navigate to="/app/caja" replace />} />
        <Route path="ingresos" element={<Income />} />
        <Route path="mas" element={<More />} />
        <Route path="inventario" element={<Inventory />} />
        <Route path="asistencia" element={<Attendance />} />
        <Route path="galeria" element={<Gallery />} />
        <Route path="perfil" element={<Profile inApp />} />
        <Route path="equipo" element={<AdminOnly><Team /></AdminOnly>} />
        <Route path="negocio" element={<AdminOnly><Business /></AdminOnly>} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
  )
}
