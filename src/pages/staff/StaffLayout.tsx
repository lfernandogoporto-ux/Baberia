import { Suspense, useEffect, useState, type ComponentType } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { Spinner, initials, useToast } from '../../components/ui'
import { enableStaffPush, pushBlocked, pushGranted, pushSupported, refreshPushSilently } from '../../lib/push'
import { errMsg } from '../../lib/supabase'
import { IconBell, IconBox, IconCalendar, IconGrid, IconCash, IconChart, IconImage, IconLogout, IconMenu, IconPeople, IconPin, IconShop, IconUser } from '../../components/icons'

type Tab = [string, ComponentType<{ size?: number }>, string]

const ROLE: Record<string, string> = { admin: 'Administración', barber: 'Barbero', receptionist: 'Recepción' }

export default function StaffLayout() {
  const { loading, session, isStaff, isAdmin, profile, settings, signOut } = useAuth()
  const location = useLocation()
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  // Avisos de citas: si ya dio permiso, se mantiene al día en silencio; si no, se le pide una vez
  const toast = useToast()
  const [pushAsk, setPushAsk] = useState(false)
  useEffect(() => {
    if (!session || !isStaff) return
    if (pushGranted()) { void refreshPushSilently(); return }
    let dismissed = false
    try { dismissed = localStorage.getItem('bc_push_dismiss') === '1' } catch { /* sin almacenamiento */ }
    setPushAsk(pushSupported() && !pushBlocked() && !dismissed)
  }, [session, isStaff])
  const activatePush = async () => {
    try {
      await enableStaffPush()
      setPushAsk(false)
      toast('Listo: te avisaremos de tus citas en este celular')
    } catch (e) {
      toast(errMsg(e), true)
    }
  }
  const dismissPush = () => {
    setPushAsk(false)
    try { localStorage.setItem('bc_push_dismiss', '1') } catch { /* sin almacenamiento */ }
  }

  if (loading) return <div className="page"><Spinner /></div>
  // Se recuerda a dónde iba (por ejemplo, el enlace del QR de asistencia) para volver ahí al entrar
  if (!session || !isStaff) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />

  const showIncome = isAdmin || profile?.role === 'barber'
  // El administrador empieza por su panel; en el celular "Ingresos" pasa a "Más" para no pasar de 5 botones
  const tabs: Tab[] = [
    ...(isAdmin ? [['/app/panel', IconGrid, 'Panel'] as Tab] : []),
    ['/app', IconCalendar, 'Agenda'],
    ['/app/clientes', IconUser, 'Clientes'],
    ['/app/caja', IconCash, 'Caja'],
    ...(showIncome && !isAdmin ? [['/app/ingresos', IconChart, 'Ingresos'] as Tab] : []),
    ['/app/mas', IconMenu, 'Más'],
  ]
  // En escritorio la barra lateral muestra también lo que en el celular está dentro de "Más"
  const manage: Tab[] = [
    ...(isAdmin ? [['/app/ingresos', IconChart, 'Ingresos y reportes'] as Tab] : []),
    ...(isAdmin ? [['/app/equipo', IconPeople, 'Equipo'] as Tab, ['/app/negocio', IconShop, 'Mi negocio'] as Tab] : []),
    ['/app/inventario', IconBox, 'Inventario'],
    ...(settings?.attendance_enabled || isAdmin ? [['/app/asistencia', IconPin, 'Asistencia'] as Tab] : []),
    ...(profile?.is_barber || isAdmin ? [['/app/galeria', IconImage, 'Galería'] as Tab] : []),
  ]
  const name = settings?.name ?? 'Bunny Barber Studio'
  const offline = !online && (
    <div className="offline-bar" role="status">Sin conexión. Ves lo último que se cargó; los cambios se podrán hacer al volver internet.</div>
  )

  return (
    <div className="staff">
      <aside className="staff-side" aria-label="Panel del equipo">
        <Link to="/" className="site-brand"><img src="/logo-256.webp" width={36} height={36} alt="" /><span>{name}</span></Link>
        <nav className="side-nav" aria-label="Principal">
          {tabs.map(([to, Icon, label]) => (
            <NavLink key={to} to={to} end={to === '/app'}><Icon size={20} />{label === 'Más' ? 'Más opciones' : label}</NavLink>
          ))}
        </nav>
        <div className="side-label">Gestión</div>
        <nav className="side-nav" aria-label="Gestión">
          {manage.map(([to, Icon, label]) => <NavLink key={to} to={to}><Icon size={20} />{label}</NavLink>)}
        </nav>
        {offline}
        <div className="side-foot">
          <Link to="/app/perfil" className="side-user">
            <span className="coin-mono sm" aria-hidden style={{ width: 38, height: 38, fontSize: '1rem' }}>{initials(profile?.full_name ?? '')}</span>
            <span style={{ minWidth: 0 }}>
              <span className="who">{profile?.full_name}</span>
              <small>{ROLE[profile?.role ?? ''] ?? ''}</small>
            </span>
          </Link>
          <button className="btn small ghost" onClick={() => void signOut()}><IconLogout size={19} />Salir</button>
        </div>
      </aside>

      <div className="staff-main">
        <header className="rail">
          <div className="rail-inner">
            <Link to="/app/perfil" className="brand-link" aria-label="Mi perfil">
              <img src="/logo-256.webp" width={40} height={40} alt="" />
              <span style={{ minWidth: 0 }}>
                <span className="brand" style={{ display: 'block' }}>{name}</span>
                <span className="who" style={{ display: 'block' }}>{profile?.full_name}</span>
              </span>
            </Link>
            <button className="btn small ghost" onClick={() => void signOut()}><IconLogout size={20} />Salir</button>
          </div>
          <div className="pole" aria-hidden />
          {offline}
        </header>
        {pushAsk && (
          <div className="push-banner" role="region" aria-label="Avisos de citas">
            <IconBell size={22} />
            <p><b>Activa los avisos de tus citas.</b> Te llega una notificación {settings?.staff_reminder_minutes ?? 15} min antes de cada cita{settings?.notify_staff_bookings !== false ? ' y cuando te hacen o cancelan una reserva' : ''}.</p>
            <button className="btn small primary" onClick={() => void activatePush()}>Activar</button>
            <button className="btn small ghost" onClick={dismissPush}>Ahora no</button>
          </div>
        )}
        <Suspense fallback={<div className="page"><Spinner /></div>}>
          <Outlet />
        </Suspense>
        <nav className="bottom-nav" aria-label="Principal">
          <ul>
            {tabs.map(([to, Icon, label]) => (
              <li key={to}>
                <NavLink to={to} end={to === '/app'}>
                  <Icon size={24} />
                  {label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  )
}
