import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg, publicUrl } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import type { Barber, CatalogItem } from '../lib/types'
import { addDays, cap, dateTimeLabel, dayLabel, mins, money, normPhone, time, todayStr } from '../lib/format'
import { Alert, Empty, Field, GroupError, Spinner, initials } from '../components/ui'
import { clean, focusFirstError, isValid, personName, phoneBO, type Errors } from '../lib/validate'
import { IconCalendar, IconCheck, IconChevronRight, IconClock, IconStar } from '../components/icons'
import { SiteHeader, usePageTitle } from '../components/site'

type Hold = { id: string; expires: number; total: number; startsAt: string }

/** Cuenta regresiva con la franja del poste girando y acortándose */
function HoldTimer({ hold, onEnd }: { hold: Hold; onEnd: () => void }) {
  const [left, setLeft] = useState(Math.max(0, hold.expires - Date.now()))
  useEffect(() => {
    const id = setInterval(() => {
      const l = Math.max(0, hold.expires - Date.now())
      setLeft(l)
      if (l === 0) onEnd()
    }, 500)
    return () => clearInterval(id)
  }, [hold.expires, onEnd])
  const s = Math.ceil(left / 1000)
  return (
    <div className="stack tight">
      <div className="row between small">
        <span className="ink2">Te guardamos este horario</span>
        <b className="num">{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</b>
      </div>
      <div className="pole-timer" role="progressbar" aria-label="Tiempo para confirmar" aria-valuemin={0} aria-valuemax={hold.total} aria-valuenow={left}>
        <div className="pole thick" style={{ transform: `scaleX(${left / hold.total})` }} />
      </div>
    </div>
  )
}

const partOfDay = (iso: string) => {
  const h = Number(time(iso).slice(0, 2))
  return h < 12 ? 'Mañana' : h < 18 ? 'Tarde' : 'Noche'
}

export default function Booking() {
  const nav = useNavigate()
  const { settings } = useAuth()
  const [step, setStep] = useState<0 | 1 | 2 | 3>(0)
  const [barbers, setBarbers] = useState<Barber[] | null>(null)
  const [barber, setBarber] = useState<Barber | null>(null)
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [date, setDate] = useState(todayStr())
  const [slots, setSlots] = useState<string[] | null>(null)
  const [hold, setHold] = useState<Hold | null>(null)
  const [expired, setExpired] = useState(false)
  const [name, setName] = useState(() => localStorage.getItem('bc_name') ?? '')
  const [phone, setPhone] = useState(() => localStorage.getItem('bc_phone') ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [errors, setErrors] = useState<Errors<'name' | 'phone'>>({})
  const [servicesError, setServicesError] = useState('')
  const holdRef = useRef<Hold | null>(null)
  usePageTitle('Reservar tu corte')
  holdRef.current = hold
  const [params] = useSearchParams()
  const [anyBarber, setAnyBarber] = useState(false)
  const [first, setFirst] = useState<{ barber_id: string; full_name: string; slot_start: string } | null | undefined>(undefined)

  const chosen = useMemo(() => (catalog ?? []).filter((c) => picked.includes(c.service_id)), [catalog, picked])
  const totalMin = chosen.reduce((a, c) => a + c.minutes, 0)
  const totalPrice = chosen.reduce((a, c) => a + Number(c.price), 0)
  // Tantos días como permita Mi negocio (antes se cortaba siempre en 14)
  const maxDays = Math.min(Math.max(settings?.max_days_ahead ?? 14, 1), 90)
  const days = useMemo(() => Array.from({ length: maxDays + 1 }, (_, i) => addDays(todayStr(), i)), [maxDays])
  const grouped = useMemo(() => {
    const g: Record<string, string[]> = {}
    ;(slots ?? []).forEach((s) => (g[partOfDay(s)] ??= []).push(s))
    return Object.entries(g)
  }, [slots])

  // Con cuenta de cliente, los datos se completan solos
  const { profile } = useAuth()
  useEffect(() => {
    if (profile?.role !== 'client') return
    setName((n) => n || profile.full_name)
    setPhone((p) => p || (profile.phone ?? '').replace(/\D/g, '').replace(/^591/, ''))
  }, [profile])

  useEffect(() => {
    void supabase.rpc('list_barbers').then(({ data, error }) => {
      if (error) setError(errMsg(error))
      const list = (data as Barber[]) ?? []
      setBarbers(list)
      // Viene del inicio ("reservar con este barbero") o de "repetir mi corte"
      const pre = list.find((b) => b.id === params.get('barbero'))
      if (pre) void chooseBarber(pre, params.get('servicios')?.split(',').filter(Boolean) ?? [])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Al salir de la pantalla se libera el horario retenido
  useEffect(() => () => {
    if (holdRef.current) void supabase.rpc('release_hold', { p_appointment: holdRef.current.id })
  }, [])

  const releaseHold = async () => {
    if (holdRef.current) await supabase.rpc('release_hold', { p_appointment: holdRef.current.id })
    setHold(null)
    setExpired(false)
  }

  const chooseBarber = async (b: Barber, preset: string[] = []) => {
    setAnyBarber(false)
    setBarber(b)
    setCatalog(null)
    setPicked([])
    setStep(1)
    const { data, error } = await supabase.rpc('barber_service_catalog', { p_barber: b.id })
    if (error) setError(errMsg(error))
    const list = (data as CatalogItem[]) ?? []
    setCatalog(list)
    if (preset.length) setPicked(preset.filter((id) => list.some((c) => c.service_id === id)))
  }

  // Cualquier barbero: se usan los servicios con su precio y tiempo normales
  const chooseAny = async () => {
    setAnyBarber(true)
    setBarber(null)
    setCatalog(null)
    setPicked([])
    setStep(1)
    const { data, error } = await supabase.from('services').select('id,name,category,description,base_price,base_minutes').eq('active', true).order('sort_order')
    if (error) setError(errMsg(error))
    setCatalog(((data ?? []) as { id: string; name: string; category: string; description: string | null; base_price: number; base_minutes: number }[])
      .map((s) => ({ service_id: s.id, name: s.name, category: s.category, description: s.description, price: s.base_price, minutes: s.base_minutes })))
  }

  const findFirst = async () => {
    setFirst(undefined)
    const { data, error } = await supabase.rpc('first_available', { p_minutes: totalMin, p_days: maxDays })
    if (error) setError(errMsg(error))
    setFirst(((data as { barber_id: string; full_name: string; slot_start: string }[]) ?? [])[0] ?? null)
  }

  const loadSlots = async (d: string) => {
    if (!barber || !totalMin) return
    setSlots(null)
    setError('')
    const { data, error } = await supabase.rpc('get_available_slots', { p_barber: barber.id, p_date: d, p_minutes: totalMin })
    if (error) setError(errMsg(error))
    setSlots(((data as { slot_start: string }[]) ?? []).map((r) => r.slot_start))
  }

  useEffect(() => {
    if (step === 2) void (anyBarber ? findFirst() : loadSlots(date))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, date])

  const pickSlot = async (iso: string, who: Barber | null = barber) => {
    if (!who) return
    setBusy(true)
    setError('')
    try {
      await releaseHold()
      if (who !== barber) setBarber(who)
      const { data: id, error } = await supabase.rpc('hold_slot', { p_barber: who.id, p_start: iso, p_service_ids: picked })
      if (error) throw error
      const { data: b } = await supabase.rpc('get_booking', { p_appointment: id })
      const fallback = (settings?.hold_minutes ?? 5) * 60000
      const exp = b?.hold_expires_at ? new Date(b.hold_expires_at as string).getTime() : Date.now() + fallback
      setHold({ id: id as string, expires: exp, total: Math.max(1, exp - Date.now()), startsAt: iso })
      setStep(3)
    } catch (e) {
      setError(errMsg(e))
      void loadSlots(date)
    } finally {
      setBusy(false)
    }
  }

  const confirm = async (e: FormEvent) => {
    e.preventDefault()
    if (!hold) return
    const errs = clean({ name: personName(name), phone: phoneBO(phone) })
    setErrors(errs)
    if (!isValid(errs)) return focusFirstError()
    setBusy(true)
    setError('')
    try {
      const { error } = await supabase.rpc('confirm_booking', { p_appointment: hold.id, p_name: name.trim(), p_phone: normPhone(phone) })
      if (error) throw error
      localStorage.setItem('bc_name', name.trim())
      localStorage.setItem('bc_phone', phone.trim())
      const id = hold.id
      holdRef.current = null // ya es una reserva: no se libera al salir
      nav(`/reserva/${id}`, { replace: true })
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  const goSlots = () => {
    if (!picked.length) return setServicesError('Elige al menos un servicio para ver los horarios')
    setServicesError('')
    setStep(2)
  }

  // Al cambiar de paso se vuelve arriba, para ver el título del paso nuevo
  useEffect(() => { window.scrollTo({ top: 0 }) }, [step])

  const back = async () => {
    setError('')
    if (step === 3) {
      await releaseHold()
      setStep(2)
    } else if (step > 0) setStep((step - 1) as 0 | 1 | 2)
  }

  const titles = ['¿Con quién te cortas?', '¿Qué te hacemos?', '¿Cuándo vienes?', 'Confirma tu reserva']
  const stepNames = ['Barbero', 'Servicios', 'Horario', 'Confirmar']
  const who = anyBarber && !barber ? 'El primero libre' : barber?.full_name

  const summary = (
    <aside className="book-aside" aria-label="Resumen de tu reserva">
      <div className="summary">
        <div className="summary-head"><h2>Tu reserva</h2></div>
        <dl>
          <div><dt>Barbero</dt><dd>{who ?? <span className="muted">Por elegir</span>}</dd></div>
          <div><dt>Servicios</dt><dd>{chosen.length ? chosen.map((c) => <span key={c.service_id} style={{ display: 'block' }}>{c.name}</span>) : <span className="muted">Por elegir</span>}</dd></div>
          <div><dt>Duración</dt><dd>{totalMin ? `Unos ${mins(totalMin)}` : '—'}</dd></div>
          <div><dt>Día y hora</dt><dd>{hold ? cap(dateTimeLabel(hold.startsAt)) : <span className="muted">Por elegir</span>}</dd></div>
        </dl>
        <div className="summary-total"><span className="ink2">Total</span><b>{money(totalPrice)}</b></div>
      </div>
      <p className="muted small" style={{ marginTop: 12 }}>Pagas en el local o por adelantado con QR. Puedes cancelar desde el enlace de tu reserva.</p>
    </aside>
  )

  return (
    <div className="site">
      <SiteHeader back={step === 0 ? { to: '/', label: 'Volver al inicio' } : { onClick: () => void back(), label: 'Paso anterior' }} />
      <main className="wrap page-pad">
        <div className="book">
          <div className="book-main stack">
            <ol className="stepper" aria-label={`Paso ${step + 1} de 4`}>
              {stepNames.map((n, i) => <li key={n} className={`${i <= step ? 'on' : ''} ${i === step ? 'cur' : ''}`} aria-current={i === step ? 'step' : undefined}><span>{i + 1}. {n}</span></li>)}
            </ol>
            <h1>{titles[step]}</h1>

            {error && <Alert tone="bad">{error}</Alert>}

            {step === 0 && (
              !barbers ? <Spinner /> : barbers.length === 0 ? (
                <div className="panel"><Empty title="Aún no hay barberos con agenda">Vuelve a intentarlo más tarde o llama a la barbería.</Empty></div>
              ) : (
                <div className="pick-grid">
                  {barbers.length > 1 && (
                    <button className="pick featured" onClick={() => void chooseAny()}>
                      <span className="coin-mono sm" aria-hidden>?</span>
                      <span className="pick-title">El primero que esté libre</span>
                      <span className="pick-sub">Te mostramos el horario más cercano con cualquier barbero.</span>
                      <span className="pick-foot"><span className="svc-go">Elegir<IconChevronRight size={16} /></span></span>
                    </button>
                  )}
                  {barbers.map((b) => (
                    <button key={b.id} className="pick" onClick={() => void chooseBarber(b)}>
                      <span className="coin-mono sm" aria-hidden>{initials(b.full_name)}</span>
                      <span className="pick-title">{b.full_name}</span>
                      <span className="pick-sub row" style={{ gap: 4 }}>
                        {b.rating != null && Number(b.ratings_count) > 0
                          ? <><IconStar size={15} filled style={{ color: 'var(--copper)' }} />{Number(b.rating).toFixed(1)} · {b.ratings_count} {Number(b.ratings_count) === 1 ? 'opinión' : 'opiniones'}</>
                          : 'Barbero del estudio'}
                      </span>
                      {!!b.photos?.length && (
                        <span className="thumbs">{b.photos.map((p) => <img key={p} src={publicUrl(p) ?? ''} alt="" loading="lazy" />)}</span>
                      )}
                      <span className="pick-foot"><span className="svc-go">Ver sus horarios<IconChevronRight size={16} /></span></span>
                    </button>
                  ))}
                </div>
              )
            )}

            {step === 1 && (
              <>
                <p className="ink2">{anyBarber ? 'Con el primero que esté libre' : `Con ${barber?.full_name}`}. Puedes elegir varios servicios.</p>
                {!catalog ? <Spinner rows={4} /> : (
                  <div className="pick-grid">
                    {catalog.map((c) => {
                      const on = picked.includes(c.service_id)
                      return (
                        <button key={c.service_id} className="pick" aria-pressed={on}
                          onClick={() => { setServicesError(''); setPicked(on ? picked.filter((x) => x !== c.service_id) : [...picked, c.service_id]) }}>
                          <span className="tick"><IconCheck size={16} strokeWidth={2.5} /></span>
                          <span className="pick-title">{c.name}</span>
                          {c.description && <span className="pick-sub">{c.description}</span>}
                          <span className="pick-foot">
                            <span className="pick-sub row" style={{ gap: 4 }}><IconClock size={15} />Unos {mins(c.minutes)}</span>
                            <b className="price num">{money(c.price)}</b>
                          </span>
                        </button>
                      )
                    })}
                  </div>
                )}
                {servicesError && <GroupError>{servicesError}</GroupError>}
                <div className="sumbar">
                  <div className="grow">
                    <div className="total">{money(totalPrice)}</div>
                    <div className="muted small">{chosen.length ? `Unos ${mins(totalMin)}` : 'Elige al menos uno'}</div>
                  </div>
                  <button className="btn primary" onClick={goSlots}>Ver horarios</button>
                </div>
                <div className="book-desk-next">
                  <button className="btn primary lg" onClick={goSlots}>Ver horarios<IconChevronRight size={18} /></button>
                </div>
              </>
            )}

            {step === 2 && anyBarber && (
              <>
                <p className="ink2">{chosen.map((c) => c.name.toLowerCase()).join(' y ')}, unos {mins(totalMin)}.</p>
                {first === undefined ? <Spinner rows={2} /> : first === null ? (
                  <div className="panel"><Empty icon={<IconCalendar size={28} />} title="No hay horarios libres en los próximos días">Prueba eligiendo un barbero o llama a la barbería.</Empty></div>
                ) : (
                  <div className="panel stack">
                    <span className="muted small">Lo más pronto posible</span>
                    <b style={{ fontSize: '1.3rem' }}>{cap(dateTimeLabel(first.slot_start))}</b>
                    <span className="ink2">con {first.full_name}</span>
                    <button className="btn primary block" disabled={busy} onClick={() => void pickSlot(first.slot_start, { id: first.barber_id, full_name: first.full_name, avatar_url: null })}>Reservar este horario</button>
                  </div>
                )}
                <button className="btn ghost block" onClick={() => { setAnyBarber(false); setStep(0) }}>Prefiero elegir barbero y hora</button>
              </>
            )}

            {step === 2 && !anyBarber && (
              <>
                <p className="ink2">{barber?.full_name}, {chosen.map((c) => c.name.toLowerCase()).join(' y ')}, unos {mins(totalMin)}.</p>
                <div className="days" role="tablist" aria-label="Día">
                  {days.map((d) => (
                    <button key={d} role="tab" aria-selected={d === date} className="day" onClick={() => setDate(d)}>
                      <span className="dw">{d === todayStr() ? 'Hoy' : dayLabel(d, { weekday: 'short' }).replace('.', '')}</span>
                      <span className="dn">{Number(d.slice(8))}</span>
                    </button>
                  ))}
                </div>
                {slots === null ? <Spinner rows={2} /> : slots.length === 0 ? (
                  <div className="panel">
                    <Empty icon={<IconCalendar size={28} />} title={`Sin horarios libres el ${dayLabel(date, { weekday: 'long', day: 'numeric' })}`}>
                      Prueba otro día o elige a otro barbero.
                    </Empty>
                  </div>
                ) : grouped.map(([part, list]) => (
                  <section key={part} className="slot-group">
                    <h3>{part}</h3>
                    <div className="slots">
                      {list.map((s) => <button key={s} className="slot" disabled={busy} onClick={() => void pickSlot(s)}>{time(s)}</button>)}
                    </div>
                  </section>
                ))}
              </>
            )}

            {step === 3 && hold && (
              <form className="stack" onSubmit={confirm} noValidate>
                <div className="panel stack tight">
                  <div className="row">
                    <span className="coin-mono sm" aria-hidden>{initials(barber?.full_name ?? '')}</span>
                    <div className="grow">
                      <div className="title" style={{ fontWeight: 650 }}>{cap(dateTimeLabel(hold.startsAt))}</div>
                      <div className="muted small">Con {barber?.full_name}</div>
                    </div>
                  </div>
                  <div className="row between small" style={{ marginTop: 6 }}>
                    <span className="ink2">{chosen.map((c) => c.name).join(' + ')}</span>
                    <b className="num">{money(totalPrice)}</b>
                  </div>
                </div>
                {expired
                  ? <Alert tone="warn">Se acabó el tiempo y el horario quedó libre otra vez. Elige otro.</Alert>
                  : <HoldTimer hold={hold} onEnd={() => setExpired(true)} />}
                {expired ? (
                  <button type="button" className="btn primary block" onClick={() => void back()}>Elegir otro horario</button>
                ) : (
                  <>
                    <Field label="Tu nombre" error={errors.name}>
                      <input value={name} onChange={(e) => { setName(e.target.value); setErrors({ ...errors, name: '' }) }} autoComplete="name" />
                    </Field>
                    <Field label="Tu celular" error={errors.phone} hint="Lo usamos para avisarte y para que puedas cancelar.">
                      <input value={phone} onChange={(e) => { setPhone(e.target.value); setErrors({ ...errors, phone: '' }) }} inputMode="tel" autoComplete="tel" placeholder="70012345" />
                    </Field>
                    <button className="btn gold lg block" disabled={busy}>{busy ? 'Confirmando…' : 'Confirmar reserva'}</button>
                    <p className="muted small center">Al confirmar recibes un enlace para ver, pagar o cancelar tu cita.</p>
                  </>
                )}
              </form>
            )}
          </div>
          {summary}
        </div>
      </main>
    </div>
  )
}
