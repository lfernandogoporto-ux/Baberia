import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { supabase, errMsg, publicUrl } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { dateTimeLabel, mins, money, normPhone, time } from '../lib/format'
import { clean, fileImage, focusFirstError, isValid, number, phoneBO, type Errors } from '../lib/validate'
import { Alert, Field, GroupError, Spinner, useConfirm } from '../components/ui'
import { SiteHeader, usePageTitle } from '../components/site'
import { SlotPicker } from '../components/SlotPicker'
import { IconBell, IconCalendar, IconGift, IconStar, IconUpload } from '../components/icons'
import { downloadIcs } from '../lib/calendar'
import { enableBookingPush, pushBlocked, pushSupported, refreshPushSilently } from '../lib/push'
import type { Status } from '../lib/types'

interface Booking {
  id: string
  status: Status
  starts_at: string
  ends_at: string
  total_price: number
  barber: string
  services: { name: string; price: number; minutes: number }[]
  stars: number | null
  card_token: string | null
  mine: boolean
  linked: boolean
  barber_id: string
  can_change: boolean
  rescheduled: boolean
}

type K = 'phone' | 'amount' | 'file' | 'stars'

export default function BookingDone() {
  const { id } = useParams()
  const { settings, profile } = useAuth()
  const ask = useConfirm()
  usePageTitle('Tu reserva')
  const [b, setB] = useState<Booking | null | undefined>(undefined)
  const [phone, setPhone] = useState(() => localStorage.getItem('bc_phone') ?? '')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [amount, setAmount] = useState('')
  const [payOpen, setPayOpen] = useState(false)
  const [stars, setStars] = useState(0)
  const [comment, setComment] = useState('')
  const [reminded, setReminded] = useState(false)
  const [moveOpen, setMoveOpen] = useState(false)
  const [newSlot, setNewSlot] = useState<string | null>(null)
  const [errors, setErrors] = useState<Errors<K>>({})

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('get_booking', { p_appointment: id })
    setB((data as Booking | null) ?? null)
  }, [id])
  useEffect(() => { void load() }, [load])

  // Si este celular ya dio permiso de avisos antes, el recordatorio de esta reserva se activa solo
  const bookingId = b?.id
  const isActive = b?.status === 'confirmed' || b?.status === 'pending'
  useEffect(() => {
    if (!bookingId || !isActive) return
    void refreshPushSilently(bookingId).then((ok) => { if (ok) setReminded(true) })
  }, [bookingId, isActive])

  if (b === undefined) return <div className="site"><SiteHeader /><main className="wrap page-pad"><Spinner /></main></div>
  if (b === null) return (
    <div className="site"><SiteHeader /><main className="wrap page-pad stack" style={{ maxWidth: 640 }}>
      <Alert tone="bad">No encontramos esta reserva. Revisa que el enlace esté completo.</Alert>
      <Link className="btn block" to="/">Ir al inicio</Link>
    </main></div>
  )

  // Si la reserva es de la cuenta abierta, no hace falta escribir el celular
  const needPhone = !b.mine
  const phoneErr = () => (needPhone ? phoneBO(phone) : '')
  const clear = (k: K) => errors[k] && setErrors({ ...errors, [k]: '' })

  const remind = async () => {
    try {
      await enableBookingPush(b.id)
      setReminded(true)
      setMsg(null)
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) })
    }
  }

  const claim = async () => {
    setBusy(true)
    const { error } = await supabase.rpc('claim_booking', { p_appointment: b.id })
    setBusy(false)
    if (error) return setMsg({ ok: false, text: errMsg(error) })
    setMsg({ ok: true, text: 'Listo: esta reserva y tu historial quedaron en tu cuenta.' })
    void load()
  }

  const rate = async (e: FormEvent) => {
    e.preventDefault()
    const errs = clean<K>({ stars: stars ? '' : 'Elige de 1 a 5 estrellas', phone: phoneErr() })
    setErrors(errs)
    if (!isValid(errs)) return focusFirstError()
    setBusy(true)
    const { error } = await supabase.rpc('rate_appointment', { p_appointment: b.id, p_phone: normPhone(phone), p_stars: stars, p_comment: comment })
    setBusy(false)
    if (error) return setMsg({ ok: false, text: errMsg(error) })
    setMsg({ ok: true, text: '¡Gracias por tu calificación!' })
    void load()
  }

  const qr = publicUrl(settings?.qr_image_path)
  const active = b.status === 'confirmed' || b.status === 'pending'

  const loadMoveSlots = async (d: string) => {
    const { data } = await supabase.rpc('slots_for_move', { p_appointment: b.id, p_date: d, p_phone: needPhone ? normPhone(phone) : null })
    return ((data as { slot_start: string }[]) ?? []).map((r) => r.slot_start)
  }

  const move = async () => {
    const errs = clean<K>({ phone: phoneErr() })
    setErrors(errs)
    if (!isValid(errs)) return focusFirstError()
    if (!newSlot) return setMsg({ ok: false, text: 'Elige la nueva hora' })
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.rpc('reschedule_booking', { p_appointment: b.id, p_new_start: newSlot, p_phone: needPhone ? normPhone(phone) : null })
    setBusy(false)
    if (error) return setMsg({ ok: false, text: errMsg(error) })
    setMsg({ ok: true, text: `Listo: tu cita ahora es el ${dateTimeLabel(newSlot)}. Te volvemos a avisar antes.` })
    setMoveOpen(false)
    setNewSlot(null)
    void load()
  }

  const cancel = async () => {
    const errs = clean<K>({ phone: phoneErr() })
    setErrors(errs)
    if (!isValid(errs)) return focusFirstError()
    if (!(await ask({ title: '¿Cancelar tu reserva?', body: 'El horario quedará libre para otra persona.', ok: 'Sí, cancelar', cancel: 'No, mantenerla', danger: true }))) return
    setBusy(true)
    setMsg(null)
    const { error } = await supabase.rpc('cancel_booking', { p_appointment: id, p_phone: normPhone(phone) })
    setBusy(false)
    if (error) setMsg({ ok: false, text: errMsg(error) })
    else { setMsg({ ok: true, text: 'Reserva cancelada. El horario quedó libre.' }); void load() }
  }

  const sendProof = async (e: FormEvent) => {
    e.preventDefault()
    const errs = clean<K>({
      phone: phoneErr(),
      amount: number(amount === '' ? b.total_price : amount, { min: 1, max: 5000, label: 'El monto' }),
      file: fileImage(file, { pdf: true }),
    })
    setErrors(errs)
    if (!isValid(errs) || !file) return focusFirstError()
    setBusy(true)
    setMsg(null)
    try {
      const ext = (file.name.split('.').pop() ?? 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
      const path = `${id}/${crypto.randomUUID()}.${ext}`
      const up = await supabase.storage.from('proofs').upload(path, file, { contentType: file.type })
      if (up.error) throw up.error
      const { error } = await supabase.rpc('submit_payment_proof', {
        p_appointment: id, p_phone: normPhone(phone), p_proof_path: path, p_amount: Number(amount || b.total_price), p_method: 'qr',
      })
      if (error) throw error
      setMsg({ ok: true, text: 'Comprobante enviado. La barbería lo revisará antes de tu cita.' })
      setFile(null)
      setPayOpen(false)
    } catch (err) {
      setMsg({ ok: false, text: errMsg(err) })
    } finally {
      setBusy(false)
    }
  }

  const phoneField = needPhone && (
    <Field label="Tu celular" error={errors.phone} hint="El mismo con el que reservaste.">
      <input value={phone} onChange={(e) => { setPhone(e.target.value); clear('phone') }} inputMode="tel" autoComplete="tel" placeholder="70012345" />
    </Field>
  )

  return (
    <div className="site">
      <SiteHeader back={{ to: profile?.role === 'client' ? '/cuenta' : '/', label: profile?.role === 'client' ? 'Ir a mi cuenta' : 'Ir al inicio' }} />
      <main className="wrap page-pad">
        <div className="done-grid">
          <div className="stack">
            <div className="stack tight">
              <h1>{active ? 'Tu lugar está reservado' : b.status === 'cancelled' ? 'Reserva cancelada' : 'Tu reserva'}</h1>
              {active && <p className="ink2">{b.mine ? 'La encuentras siempre en tu cuenta.' : 'Guarda este enlace: con él puedes ver, pagar o cancelar tu reserva.'} Llega unos minutos antes.</p>}
            </div>

            <article className="ticket">
              <div className="ticket-head">
                <span className="badge" style={{ background: 'rgba(201,149,90,.16)', color: 'var(--brand)' }}><StatusLabel status={b.status} /></span>
                <div className="ticket-when">{dateTimeLabel(b.starts_at)}</div>
                <span style={{ opacity: 0.75 }}>Con {b.barber} · {settings?.name ?? 'Bunny Barber Studio'}</span>
              </div>
              <div className="ticket-body">
                {b.services.map((s, i) => (
                  <div key={i} className="item">
                    <span className="grow">{s.name} <span className="muted small">· unos {mins(s.minutes)}</span></span>
                    <span className="price">{money(s.price)}</span>
                  </div>
                ))}
              </div>
              <div className="ticket-cut" aria-hidden />
              <div className="item">
                <b className="grow">Total a pagar</b>
                <b className="price" style={{ fontSize: '1.3rem' }}>{money(b.total_price)}</b>
              </div>
              {settings?.address && <div className="item small ink2" style={{ borderTop: '1px solid var(--line)', minHeight: 52 }}>{settings.address}</div>}
            </article>

            {msg && <Alert tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Alert>}

            {b.status === 'completed' && (
              b.stars ? (
                <p className="ink2 row" style={{ gap: 4 }}>Tu calificación:{Array.from({ length: b.stars }, (_, i) => <IconStar key={i} size={18} filled style={{ color: 'var(--copper)' }} />)}</p>
              ) : (
                <form className="panel stack" onSubmit={rate} noValidate>
                  <h2>¿Cómo te fue con {b.barber.split(' ')[0]}?</h2>
                  <div className={`stack tight ${errors.stars ? 'field invalid' : ''}`}>
                    <div className="row" role="radiogroup" aria-label="Calificación">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} ${n === 1 ? 'estrella' : 'estrellas'}`}
                          className="btn icon ghost" style={{ color: n <= stars ? 'var(--copper)' : 'var(--muted)' }} onClick={() => { setStars(n); clear('stars') }}>
                          <IconStar size={30} filled={n <= stars} />
                        </button>
                      ))}
                    </div>
                    {errors.stars && <GroupError>{errors.stars}</GroupError>}
                  </div>
                  <Field label="Comentario (opcional)" hint="Máximo 500 caracteres."><textarea rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
                  {phoneField}
                  <button className="btn primary block" disabled={busy}>Enviar calificación</button>
                </form>
              )
            )}
          </div>

          <aside className="stack">
            {active && (
              <div className={`panel stack remind-card ${reminded ? 'on' : ''}`}>
                <h3 className="row"><IconBell size={20} />{reminded ? 'Recordatorio activado' : '¿Te avisamos antes?'}</h3>
                {reminded ? (
                  <p className="ink2 small">Te llega una notificación a este celular {settings?.reminder_minutes ?? 30} minutos antes de tu cita.</p>
                ) : pushSupported() ? (
                  pushBlocked() ? (
                    <p className="ink2 small">Bloqueaste las notificaciones de esta página. Actívalas en los ajustes del navegador (el candado junto a la dirección) y vuelve a tocar el botón.</p>
                  ) : (
                    <>
                      <p className="ink2 small">Te mandamos una notificación a este celular {settings?.reminder_minutes ?? 30} minutos antes. Sin mensajes de texto ni llamadas.</p>
                      <button className="btn primary block" onClick={() => void remind()}><IconBell size={20} />Sí, avisarme</button>
                    </>
                  )
                ) : (
                  <p className="ink2 small">En iPhone, agrega esta página a la pantalla de inicio (Compartir → Agregar a inicio) para recibir el aviso. O usa “Agregar a mi calendario”.</p>
                )}
              </div>
            )}
            {(active || b.card_token || (profile?.role === 'client' && !b.mine && !b.linked) || !profile) && (
              <div className="panel stack">
                <h3>{active ? 'Tu cita' : 'Opciones'}</h3>
                {profile?.role === 'client' && !b.mine && !b.linked && (
                  <button className="btn block" disabled={busy} onClick={() => void claim()}>Guardar esta reserva en mi cuenta</button>
                )}
                {active && (
                  <button className="btn block" onClick={() => downloadIcs({
                    id: b.id, start: b.starts_at, end: b.ends_at,
                    title: `Corte en ${settings?.name ?? 'Bunny Barber Studio'}`,
                    description: `${b.services.map((s) => s.name).join(' + ')} con ${b.barber}. Reserva: ${window.location.href}`,
                    location: settings?.address,
                  })}><IconCalendar size={20} />Agregar a mi calendario</button>
                )}
                {b.card_token && <Link className="btn block" to={`/tarjeta/${b.card_token}`}><IconGift size={20} />Ver mi tarjeta de sellos</Link>}
                {!profile && (
                  <p className="ink2 small"><Link to="/cuenta">Crea tu cuenta</Link> para ver todas tus reservas y tu tarjeta de sellos en un solo lugar.</p>
                )}
              </div>
            )}

            {active && (
              <>
                {!payOpen ? (
                  <div className="panel stack">
                    <h3>Pago por adelantado</h3>
                    <p className="ink2 small">Es opcional: también puedes pagar en el local.</p>
                    <button className="btn primary block" onClick={() => setPayOpen(true)}>Pagar con QR</button>
                  </div>
                ) : (
                  <form className="panel stack" onSubmit={sendProof} noValidate>
                    <h3>Pago por adelantado</h3>
                    <p className="ink2 small">Es opcional: también puedes pagar en el local. Escanea el QR, paga y sube la foto del comprobante.</p>
                    {qr
                      ? <img src={qr} alt="QR de pago de la barbería" style={{ width: '100%', maxWidth: 240, margin: '0 auto', borderRadius: 12, background: '#fff', padding: 8 }} />
                      : <Alert tone="info">La barbería todavía no subió su QR. Paga en el local.</Alert>}
                    <Field label="Monto que pagaste (Bs)" error={errors.amount} hint={`Si lo dejas vacío, se toma el total: ${money(b.total_price)}.`}>
                      <input type="number" inputMode="decimal" min="1" step="0.5" value={amount} placeholder={String(b.total_price)} onChange={(e) => { setAmount(e.target.value); clear('amount') }} />
                    </Field>
                    <Field label="Foto del comprobante" error={errors.file} hint="Foto o PDF de hasta 5 MB.">
                      <input type="file" accept="image/*,application/pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); clear('file') }} />
                    </Field>
                    {phoneField}
                    <div className="row">
                      <button type="button" className="btn ghost" onClick={() => setPayOpen(false)}>Cerrar</button>
                      <button className="btn primary grow" disabled={busy}><IconUpload size={20} />Enviar comprobante</button>
                    </div>
                  </form>
                )}
                <div className="panel stack">
                  <h3>¿Cambias de planes?</h3>
                  {b.can_change ? (
                    <>
                      {!payOpen && phoneField}
                      {!moveOpen ? (
                        <button className="btn primary block" onClick={() => { setMoveOpen(true); setNewSlot(null) }}>Cambiar fecha u hora</button>
                      ) : (
                        <div className="stack tight">
                          {needPhone && phone.replace(/\D/g, '').length < 8
                            ? <p className="muted small">Escribe arriba el celular con el que reservaste para ver los horarios.</p>
                            : <SlotPicker load={loadMoveSlots} reloadKey={b.starts_at} value={newSlot} onPick={setNewSlot} maxDays={settings?.max_days_ahead ?? 30} />}
                          <div className="row">
                            <button className="btn ghost" onClick={() => setMoveOpen(false)}>Cerrar</button>
                            <button className="btn primary grow" disabled={busy || !newSlot} onClick={() => void move()}>{newSlot ? `Pasar a ${time(newSlot)}` : 'Elige la hora'}</button>
                          </div>
                        </div>
                      )}
                      <button className="btn danger ghost block" disabled={busy} onClick={() => void cancel()}>Cancelar mi reserva</button>
                    </>
                  ) : (
                    <p className="ink2 small">Falta poco para tu cita: ya no se puede cambiar ni cancelar desde la app. Escribe o llama a la barbería.</p>
                  )}
                </div>
              </>
            )}
            <Link className="btn ghost block" to={profile?.role === 'client' ? '/cuenta' : '/'}>{profile?.role === 'client' ? 'Ir a mi cuenta' : 'Ir al inicio'}</Link>
          </aside>
        </div>
      </main>
    </div>
  )
}

const LABELS: Record<Status, string> = {
  held: 'Retenida', pending: 'Pendiente', confirmed: 'Confirmada', in_progress: 'En curso', completed: 'Terminada', cancelled: 'Cancelada', no_show: 'No llegó',
}
function StatusLabel({ status }: { status: Status }) { return <>{LABELS[status]}</> }
