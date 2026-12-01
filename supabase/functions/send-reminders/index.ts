// Avisos push de la barbería. Lo llama pg_cron cada 5 minutos con el encabezado x-cron-secret (guardado en app_secrets).
//  1. Recordatorio al cliente   (shop_settings.reminder_minutes antes, por defecto 30)
//  2. Recordatorio al barbero   (shop_settings.staff_reminder_minutes antes, por defecto 15)
//  3. Al barbero: reserva nueva, cancelada o cambiada de hora (si notify_staff_bookings está activo)
import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import webpush from 'npm:web-push@3.6.7'

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

const TZ = 'America/La_Paz'
const hour = (iso: string) =>
  new Intl.DateTimeFormat('es-BO', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: TZ }).format(new Date(iso))
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d)
/** "hoy a las 15:30", "mañana a las 10:00" o "sáb 6 a las 11:00" */
const when = (iso: string) => {
  const d = new Date(iso)
  const today = dayKey(new Date())
  const tomorrow = dayKey(new Date(Date.now() + 86400000))
  const k = dayKey(d)
  const day = k === today ? 'hoy' : k === tomorrow ? 'mañana'
    : new Intl.DateTimeFormat('es-BO', { weekday: 'short', day: 'numeric', timeZone: TZ }).format(d).replace('.', '')
  return `${day} a las ${hour(iso)}`
}
/** Compara instantes como números: el texto de Postgres (+00:00) y el de JS (Z) no se pueden comparar como texto */
const ms = (iso: string) => new Date(iso).getTime()
const first = (name: string | null | undefined, fallback: string) => name?.trim().split(/\s+/)[0] || fallback

type Sub = { id: string; endpoint: string; p256dh: string; auth: string }
type Appt = {
  id: string; barber_id: string; starts_at: string; status: string; source: string
  client_reminded_at: string | null; staff_reminded_at: string | null; staff_notified_at: string | null
  clients: { full_name: string; user_id: string | null } | null
  barber: { full_name: string } | null
  appointment_items: { name: string }[]
}

let sent = 0
let removed = 0

async function push(subs: Sub[], payload: Record<string, string>) {
  const seen = new Set<string>()
  for (const s of subs) {
    if (seen.has(s.endpoint)) continue
    seen.add(s.endpoint)
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 1800 })
      sent++
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode
      if (code === 404 || code === 410) { await db.from('push_subscriptions').delete().eq('id', s.id); removed++ }
    }
  }
}

const COLS = 'endpoint,id,p256dh,auth'
async function barberDevices(barberId: string): Promise<Sub[]> {
  const { data } = await db.from('push_subscriptions').select(COLS).eq('user_id', barberId)
  return (data as Sub[]) ?? []
}
async function clientDevices(a: Appt): Promise<Sub[]> {
  const { data: links } = await db.from('push_booking_links').select('endpoint').eq('appointment_id', a.id)
  const endpoints = (links ?? []).map((l) => l.endpoint as string)
  const out: Sub[] = []
  if (endpoints.length) {
    const { data } = await db.from('push_subscriptions').select(COLS).in('endpoint', endpoints)
    out.push(...((data as Sub[]) ?? []))
  }
  // Cliente con cuenta: le llegan los avisos de todas sus reservas
  const uid = a.clients?.user_id
  if (uid && uid !== a.barber_id) {
    const { data } = await db.from('push_subscriptions').select(COLS).eq('user_id', uid)
    out.push(...((data as Sub[]) ?? []))
  }
  return out
}

Deno.serve(async (req) => {
  const { data: secrets } = await db.from('app_secrets').select('key,value')
  const s = Object.fromEntries((secrets ?? []).map((r) => [r.key, r.value]))
  if (!s.cron_secret || req.headers.get('x-cron-secret') !== s.cron_secret) {
    return new Response('No autorizado', { status: 401 })
  }
  webpush.setVapidDetails(s.vapid_subject, s.vapid_public, s.vapid_private)
  sent = 0
  removed = 0

  const { data: settings } = await db.from('shop_settings')
    .select('name,reminder_minutes,staff_reminder_minutes,notify_staff_bookings').eq('id', 1).single()
  const shop = settings?.name ?? 'Barbería'
  const clientAhead = settings?.reminder_minutes ?? 30
  const staffAhead = settings?.staff_reminder_minutes ?? 15
  const now = new Date()
  const nowIso = now.toISOString()
  const at = (mins: number) => new Date(now.getTime() + mins * 60000).toISOString()
  const SEL = 'id,barber_id,starts_at,status,source,client_reminded_at,staff_reminded_at,staff_notified_at,clients(full_name,user_id),barber:barber_id(full_name),appointment_items(name)'

  // ===== 1 y 2. Recordatorios antes de la cita =====
  const { data: due, error } = await db.from('appointments').select(SEL)
    .in('status', ['pending', 'confirmed'])
    .or('client_reminded_at.is.null,staff_reminded_at.is.null')
    .gte('starts_at', nowIso).lte('starts_at', at(Math.max(clientAhead, staffAhead)))
    .limit(200)
  if (error) return new Response(error.message, { status: 500 })
  let reminders = 0

  for (const a of (due as unknown as Appt[]) ?? []) {
    const client = first(a.clients?.full_name, 'Un cliente')
    const barber = first(a.barber?.full_name, 'tu barbero')
    const services = a.appointment_items.map((i) => i.name).join(' + ')
    if (!a.client_reminded_at && ms(a.starts_at) <= now.getTime() + clientAhead * 60000) {
      await push(await clientDevices(a), {
        title: `${shop}: tu cita es ${when(a.starts_at)}`,
        body: `Te esperamos con ${barber}${services ? ` para ${services.toLowerCase()}` : ''}. Si no puedes venir, cancela desde tu reserva.`,
        url: `/reserva/${a.id}`, tag: `cita-${a.id}`,
      })
      await db.from('appointments').update({ client_reminded_at: new Date().toISOString(), reminder_sent_at: new Date().toISOString() }).eq('id', a.id)
      reminders++
    }
    if (!a.staff_reminded_at && ms(a.starts_at) <= now.getTime() + staffAhead * 60000) {
      await push(await barberDevices(a.barber_id), {
        title: `Cita ${when(a.starts_at)}`,
        body: `${client}${services ? ` · ${services}` : ''}. Llega en unos minutos.`,
        url: '/app', tag: `cita-staff-${a.id}`,
      })
      await db.from('appointments').update({ staff_reminded_at: new Date().toISOString() }).eq('id', a.id)
      reminders++
    }
  }

  // ===== 3. Reservas nuevas y cancelaciones para el barbero =====
  let notices = 0
  const { data: fresh } = await db.from('appointments').select(SEL)
    .is('staff_notified_at', null).in('status', ['pending', 'confirmed', 'in_progress', 'completed', 'no_show'])
    .limit(200)
  for (const a of (fresh as unknown as Appt[]) ?? []) {
    // Las del local (sin reserva) y las que ya pasaron se marcan sin avisar
    if (settings?.notify_staff_bookings !== false && a.source === 'reservation' && ms(a.starts_at) > now.getTime()) {
      await push(await barberDevices(a.barber_id), {
        title: `Nueva reserva: ${first(a.clients?.full_name, 'un cliente')}`,
        body: `${when(a.starts_at)}${a.appointment_items.length ? ` · ${a.appointment_items.map((i) => i.name).join(' + ')}` : ''}`,
        url: '/app', tag: `nueva-${a.id}`,
      })
      notices++
    }
    await db.from('appointments').update({ staff_notified_at: new Date().toISOString() }).eq('id', a.id)
  }

  const { data: cancelled } = await db.from('appointments').select(SEL)
    .eq('status', 'cancelled').is('cancel_notified_at', null).limit(200)
  for (const a of (cancelled as unknown as Appt[]) ?? []) {
    // Solo si el barbero ya sabía de esa reserva y todavía no pasó
    if (settings?.notify_staff_bookings !== false && a.staff_notified_at && ms(a.starts_at) > now.getTime()) {
      await push(await barberDevices(a.barber_id), {
        title: `Se canceló una reserva`,
        body: `${first(a.clients?.full_name, 'Un cliente')} · ${when(a.starts_at)}. El horario quedó libre.`,
        url: '/app', tag: `cancelada-${a.id}`,
      })
      notices++
    }
    await db.from('appointments').update({ cancel_notified_at: new Date().toISOString() }).eq('id', a.id)
  }

  // Citas que cambiaron de hora o de barbero
  const { data: moved } = await db.from('appointments')
    .select('id,barber_id,starts_at,previous_starts_at,previous_barber_id,clients(full_name),barber:barber_id(full_name)')
    .not('rescheduled_at', 'is', null).is('reschedule_notified_at', null).in('status', ['pending', 'confirmed']).limit(200)
  type Moved = { id: string; barber_id: string; starts_at: string; previous_starts_at: string | null; previous_barber_id: string | null
    clients: { full_name: string } | null; barber: { full_name: string } | null }
  for (const a of (moved as unknown as Moved[]) ?? []) {
    if (settings?.notify_staff_bookings !== false && ms(a.starts_at) > now.getTime()) {
      const who = first(a.clients?.full_name, 'Un cliente')
      await push(await barberDevices(a.barber_id), {
        title: `Cita cambiada: ${who}`,
        body: `Ahora es ${when(a.starts_at)}${a.previous_starts_at && a.previous_barber_id === a.barber_id ? ` (antes ${when(a.previous_starts_at)})` : ''}.`,
        url: '/app', tag: `movida-${a.id}`,
      })
      if (a.previous_barber_id && a.previous_barber_id !== a.barber_id) {
        await push(await barberDevices(a.previous_barber_id), {
          title: `${who} pasó a ${first(a.barber?.full_name, 'otro barbero')}`,
          body: `Ya no está en tu agenda${a.previous_starts_at ? ` (${when(a.previous_starts_at)})` : ''}.`,
          url: '/app', tag: `movida-${a.id}`,
        })
      }
      notices++
    }
    await db.from('appointments').update({ reschedule_notified_at: new Date().toISOString() }).eq('id', a.id)
  }

  return new Response(JSON.stringify({ reminders, notices, sent, removed }), { headers: { 'Content-Type': 'application/json' } })
})
