import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import type { AttendanceStatus } from '../lib/types'
import { QR } from './qr'

/** Llave de la pantalla emparejada (TV, tablet o celular viejo del local) */
export const SCREEN_KEY = 'bc_screen_key'
export const readScreenKey = () => { try { return localStorage.getItem(SCREEN_KEY) } catch { return null } }
export const saveScreenKey = (k: string | null) => {
  try { if (k) localStorage.setItem(SCREEN_KEY, k); else localStorage.removeItem(SCREEN_KEY) } catch { /* sin almacenamiento */ }
}

/** El QR lleva a la app con el código: se escanea con la cámara normal del celular */
export const markUrl = (code: string) => `${window.location.origin}/app/asistencia?c=${encodeURIComponent(code)}`

export const STATUS_LABEL: Record<AttendanceStatus, [string, string]> = {
  a_tiempo: ['A tiempo', 'ok'],
  tarde: ['Tarde', 'warn'],
  falta: ['Faltó', 'bad'],
  permiso: ['Permiso', 'info'],
  pendiente: ['Aún no llega', 'ink'],
  sin_horario: ['Sin horario', 'ink'],
}

export const hm = (mins: number) => {
  const m = Math.max(0, Math.round(mins))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

type CodeState =
  | { kind: 'loading' }
  | { kind: 'ok'; code: string; expires: number; total: number }
  | { kind: 'inactive' }
  | { kind: 'denied'; msg: string }
  | { kind: 'error'; msg: string }

/** Pide el código vigente y lo renueva justo cuando vence (cada 30 s) */
export function useAttendanceCode(screenKey: string | null, enabled = true) {
  const [st, setSt] = useState<CodeState>({ kind: 'loading' })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const load = useCallback(async () => {
    clearTimeout(timer.current)
    const { data, error } = await supabase.rpc('attendance_screen_code', { p_key: screenKey })
    if (error) {
      const msg = errMsg(error)
      // Sin internet o error pasajero: se reintenta; si la pantalla ya no está autorizada, se avisa
      if (/no autorizada/i.test(msg)) return setSt({ kind: 'denied', msg })
      setSt({ kind: 'error', msg })
      timer.current = setTimeout(() => void load(), 5000)
      return
    }
    const d = data as { active: boolean; code?: string; expires_at?: string; server_now?: string }
    if (!d.active || !d.code) {
      setSt({ kind: 'inactive' })
      timer.current = setTimeout(() => void load(), 30000)
      return
    }
    // Se corrige la diferencia de reloj entre la pantalla y el servidor
    const offset = Date.now() - new Date(d.server_now!).getTime()
    const expires = new Date(d.expires_at!).getTime() + offset
    setSt({ kind: 'ok', code: d.code, expires, total: 30000 })
    timer.current = setTimeout(() => void load(), Math.max(1000, expires - Date.now() + 300))
  }, [screenKey])

  useEffect(() => {
    if (!enabled) return
    void load()
    return () => clearTimeout(timer.current)
  }, [load, enabled])

  return st
}

/** Cuenta regresiva del código */
export function CodeCountdown({ expires, total }: { expires: number; total: number }) {
  const [left, setLeft] = useState(Math.max(0, expires - Date.now()))
  useEffect(() => {
    const id = setInterval(() => setLeft(Math.max(0, expires - Date.now())), 250)
    return () => clearInterval(id)
  }, [expires])
  return (
    <div className="code-count" role="timer" aria-label={`El código cambia en ${Math.ceil(left / 1000)} segundos`}>
      <div className="pole-timer"><div className="pole thick" style={{ transform: `scaleX(${Math.min(1, left / total)})` }} /></div>
      <span>Cambia en {Math.ceil(left / 1000)} s</span>
    </div>
  )
}

/** Bloque con el QR de asistencia (para la TV, la tablet o el celular de recepción) */
export function AttendanceCode({ screenKey, size = 280, onDenied }: { screenKey: string | null; size?: number; onDenied?: () => void }) {
  const st = useAttendanceCode(screenKey)
  useEffect(() => { if (st.kind === 'denied') onDenied?.() }, [st.kind, onDenied])
  if (st.kind === 'loading') return <div className="code-box" style={{ minHeight: size }} />
  if (st.kind === 'inactive') return <p className="code-note">El QR de asistencia en pantalla no está activo. El administrador lo elige en Asistencia → Configurar.</p>
  if (st.kind === 'denied') return <p className="code-note">{st.msg}</p>
  if (st.kind === 'error') return <p className="code-note">Sin conexión con el servidor. Reintentando…</p>
  return (
    <div className="code-box">
      <QR value={markUrl(st.code)} size={size} label="Código QR de asistencia: escanéalo con tu celular para marcar" />
      <CodeCountdown expires={st.expires} total={st.total} />
    </div>
  )
}
