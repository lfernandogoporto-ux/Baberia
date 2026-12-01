import { Link, Navigate, useLocation } from 'react-router-dom'
import { AuthShell, usePageTitle } from '../components/site'
import { useAuth } from '../lib/auth'
import { Alert, Spinner } from '../components/ui'
import { AuthForm } from '../components/AuthForm'

/** Entrada del equipo (barberos, recepción y administración) */
export default function Login() {
  const { session, isStaff, isAdmin, loading, settings, profile } = useAuth()
  const from = (useLocation().state as { from?: string } | null)?.from
  usePageTitle('Entrar al equipo')

  if (loading) return <div className="page"><Spinner rows={2} /></div>
  if (session && isStaff) return <Navigate to={from?.startsWith('/app') ? from : isAdmin ? '/app/panel' : '/app'} replace />

  return (
    <AuthShell
      title="Entrar al equipo"
      lead={`${settings?.name ?? 'Bunny Barber Studio'}. Acceso para barberos, recepción y administración.`}
      points={['Agenda del día en vivo, fila y cobros', 'Clientes, sellos y caja en un solo lugar', 'Ingresos, comisiones e inventario']}
    >
      {session && profile?.role === 'client' && (
        <Alert tone="warn">
          Tu cuenta es de cliente. Si trabajas aquí, pide al administrador que te invite con este mismo correo. <Link to="/cuenta">Ir a mi cuenta de cliente</Link>
        </Alert>
      )}
      <AuthForm audience="staff" onDone={() => { /* al cargarse el perfil, la redirección de arriba lleva a cada uno a su pantalla */ }} />
      <p className="muted small center">¿Eres cliente? <Link to="/cuenta">Entra aquí a tu cuenta</Link></p>
    </AuthShell>
  )
}
