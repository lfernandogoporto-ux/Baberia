import { supabase } from './supabase'

const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!VAPID

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4)
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, (c) => c.charCodeAt(0))
}

/** El navegador ya dio permiso antes: se puede suscribir sin preguntar de nuevo */
export const pushGranted = () => pushSupported() && Notification.permission === 'granted'
export const pushBlocked = () => pushSupported() && Notification.permission === 'denied'

async function subscribe() {
  if (!pushSupported()) throw new Error('Este navegador no permite avisos. En iPhone, primero agrega la app a la pantalla de inicio.')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('No diste permiso para los avisos. Puedes activarlo en los ajustes del navegador.')
  const reg = await navigator.serviceWorker.ready
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID!) }))
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } }
  return j
}

/** Avisos ligados a la cuenta abierta: al barbero, sus citas; al cliente con cuenta, todas sus reservas */
export async function enableStaffPush() {
  const s = await subscribe()
  const { error } = await supabase.rpc('save_push_subscription', { p_endpoint: s.endpoint, p_p256dh: s.keys.p256dh, p_auth: s.keys.auth })
  if (error) throw error
}

/** Aviso para el cliente: recordatorio de su reserva */
export async function enableBookingPush(appointmentId: string) {
  const s = await subscribe()
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: s.endpoint, p_p256dh: s.keys.p256dh, p_auth: s.keys.auth, p_appointment: appointmentId,
  })
  if (error) throw error
}

export const enableAccountPush = enableStaffPush

/** ¿Este celular ya recibe avisos (de la cuenta o de esta reserva)? Sin preguntar nada al usuario. */
export async function pushStatus(appointmentId?: string): Promise<{ device: boolean; account: boolean; booking: boolean }> {
  const none = { device: false, account: false, booking: false }
  if (!pushGranted()) return none
  try {
    const reg = await navigator.serviceWorker.ready
    const sub = await reg.pushManager.getSubscription()
    if (!sub) return none
    const { data } = await supabase.rpc('push_status', { p_endpoint: sub.endpoint, p_appointment: appointmentId ?? null })
    return (data as typeof none) ?? none
  } catch {
    return none
  }
}

/**
 * Si el permiso ya estaba dado, deja este celular al día en silencio (por ejemplo, en un celular nuevo
 * o si el navegador renovó la suscripción). No muestra ninguna ventana.
 */
export async function refreshPushSilently(appointmentId?: string) {
  if (!pushGranted()) return false
  try {
    if (appointmentId) await enableBookingPush(appointmentId)
    else await enableStaffPush()
    return true
  } catch {
    return false
  }
}
