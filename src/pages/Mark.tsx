import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { time } from '../lib/format'
import { AttendanceCode, readScreenKey, saveScreenKey } from '../components/attendance'

/**
 * /marcar: pantalla de asistencia para la TV, una tablet, un celular viejo o el celular de recepción.
 * - Si esta pantalla ya está conectada (o quien la abre es administración/recepción), muestra el QR que cambia cada 30 s.
 * - Si no, muestra un código de 6 dígitos: el administrador lo escribe en la app y la pantalla queda conectada.
 */
export default function Mark() {
  const { isFrontDesk, settings, loading } = useAuth()
  const [params] = useSearchParams()
  const nav = useNavigate()
  const [key, setKey] = useState<string | null>(() => readScreenKey())
  const [now, setNow] = useState(new Date())

  // Un enlace con ?k= (desde la app del administrador) conecta esta pantalla y se borra de la barra
  useEffect(() => {
    const k = params.get('k')
    if (k) { saveScreenKey(k); setKey(k); nav('/marcar', { replace: true }) }
  }, [params, nav])

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  // Mantiene la pantalla encendida mientras se muestra (si el navegador lo permite)
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    const nav2 = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }
    const ask = () => { void nav2.wakeLock?.request('screen').then((l) => { lock = l }).catch(() => {}) }
    ask()
    const vis = () => document.visibilityState === 'visible' && ask()
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); void lock?.release().catch(() => {}) }
  }, [])

  const forget = useCallback(() => { saveScreenKey(null); setKey(null) }, [])
  // Estable entre segundos del reloj, para no reiniciar la espera de aprobación
  const paired = useCallback((k: string) => { saveScreenKey(k); setKey(k) }, [])
  const showCode = !!key || isFrontDesk
  const shop = settings?.name ?? 'Bunny Barber Studio'

  return (
    <div className="mark-screen" data-theme="dark">
      <header className="mark-head">
        <div className="mark-shop"><img src="/logo-256.webp" alt="" width={56} height={56} />{shop}</div>
        <div className="mark-clock num">{time(now.toISOString())}</div>
      </header>
      <div className="pole thick" aria-hidden />
      <main className="mark-body">
        {loading ? null : showCode ? (
          <>
            <div className="mark-copy">
              <h1>Asistencia del equipo</h1>
              <ol className="mark-steps">
                <li>Abre la <b>cámara</b> de tu celular.</li>
                <li>Apunta a este código.</li>
                <li>Toca el enlace: se marca tu <b>llegada</b> o tu <b>salida</b>.</li>
              </ol>
              <p className="mark-muted">El código cambia cada 30 segundos: una foto no sirve para marcar desde otro lugar.</p>
              {key && !isFrontDesk && <button className="btn small ghost on-dark" onClick={forget}>Desconectar esta pantalla</button>}
              {!key && isFrontDesk && <p className="mark-muted">Lo estás mostrando con tu cuenta. Para dejarlo fijo en una TV, conéctala desde Asistencia → Configurar.</p>}
            </div>
            <AttendanceCode screenKey={key} size={Math.min(420, Math.round(window.innerHeight * 0.5))} onDenied={key ? forget : undefined} />
          </>
        ) : <Pairing onPaired={paired} />}
      </main>
    </div>
  )
}

/** Muestra un código de 6 dígitos y espera a que el administrador lo apruebe */
function Pairing({ onPaired }: { onPaired: (key: string) => void }) {
  const [p, setP] = useState<{ code: string; token: string } | null>(null)
  const [error, setError] = useState('')

  const start = useCallback(async () => {
    setError('')
    const { data, error } = await supabase.rpc('attendance_pair_start')
    if (error) { setError(errMsg(error)); setTimeout(() => void start(), 10000); return }
    const d = data as { code: string; device_token: string }
    setP({ code: d.code, token: d.device_token })
  }, [])
  useEffect(() => { void start() }, [start])

  useEffect(() => {
    if (!p) return
    const id = setInterval(async () => {
      const { data } = await supabase.rpc('attendance_pair_poll', { p_token: p.token })
      const d = data as { status: 'waiting' | 'ok' | 'expired'; screen_key?: string } | null
      if (d?.status === 'ok' && d.screen_key) { clearInterval(id); onPaired(d.screen_key) }
      if (d?.status === 'expired') { clearInterval(id); void start() }
    }, 3000)
    return () => clearInterval(id)
  }, [p, start, onPaired])

  return (
    <>
      <div className="mark-copy">
        <h1>Conectar esta pantalla</h1>
        <ol className="mark-steps">
          <li>En tu celular, entra a la app como administrador.</li>
          <li>Ve a <b>Asistencia → Configurar → Conectar una pantalla</b>.</li>
          <li>Escribe este código. La pantalla queda conectada y muestra el QR para marcar.</li>
        </ol>
        <p className="mark-muted">Solo se hace una vez. El código cambia cada 15 minutos.</p>
        <Link to="/login" className="mark-muted" style={{ color: 'inherit' }}>¿Eres administración o recepción? Entra aquí para mostrar el QR con tu cuenta.</Link>
      </div>
      <div className="pair-code" aria-live="polite">
        {error ? <p className="code-note">{error}</p> : p
          ? <><span className="pair-label">Código para conectar</span><b className="num">{p.code.slice(0, 3)} {p.code.slice(3)}</b></>
          : <span className="pair-label">Preparando…</span>}
      </div>
    </>
  )
}
