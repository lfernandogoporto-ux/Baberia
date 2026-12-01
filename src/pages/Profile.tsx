import { Navigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { ProfileForm } from '../components/ProfileForm'
import { Spinner } from '../components/ui'
import { SiteHeader } from '../components/site'

/** /perfil y /app/perfil: mis datos, correo y contraseña. También es donde llega el enlace de "olvidé mi contraseña". */
export default function Profile({ inApp = false }: { inApp?: boolean }) {
  const { session, loading, isStaff } = useAuth()
  if (loading) return <div className="page"><Spinner rows={3} /></div>
  if (!session) return <Navigate to="/cuenta" replace />
  const body = (
    <div className="page stack">
      <h1>Mi perfil</h1>
      <ProfileForm />
    </div>
  )
  if (inApp) return body
  return <div className="site"><SiteHeader back={{ to: isStaff ? '/app' : '/cuenta', label: 'Volver' }} />{body}</div>
}
