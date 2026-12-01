import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { supabase, errMsg } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import type { CatalogItem, ClientRow, Profile } from '../../lib/types'
import { cap, dateTimeLabel, mins, money } from '../../lib/format'
import { waLink } from '../../lib/share'
import { Alert, Field, GroupError, Modal, Spinner, initials, useToast } from '../../components/ui'
import { SlotPicker } from '../../components/SlotPicker'
import { clean, focusFirstError, isValid, personName, phoneBO, type Errors } from '../../lib/validate'
import { IconChat, IconCheck } from '../../components/icons'

type ClientPick = { id: string; full_name: string; phone: string | null } | null

/** A. Agendar una cita futura desde el panel (cliente que llama o escribe) */
export function StaffBookModal({ barbers, barberId, lockBarber, onClose, onDone }: { barbers: Profile[]; barberId: string; lockBarber: boolean; onClose: () => void; onDone: () => void }) {
  const { settings } = useAuth()
  const toast = useToast()
  const [q, setQ] = useState('')
  const [found, setFound] = useState<ClientRow[]>([])
  const [client, setClient] = useState<ClientPick>(null)
  const [isNew, setIsNew] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [bid, setBid] = useState(barberId || barbers[0]?.id || '')
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [slot, setSlot] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Errors<'name' | 'phone' | 'client' | 'services' | 'slot'>>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ id: string; start: string; who: string; phone: string | null } | null>(null)

  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setFound([]); return }
    const id = setTimeout(() => {
      void supabase.rpc('clients_overview', { p_search: t }).then(({ data }) => setFound(((data as ClientRow[]) ?? []).slice(0, 6)))
    }, 250)
    return () => clearTimeout(id)
  }, [q])

  useEffect(() => {
    setCatalog(null)
    setPicked([])
    setSlot(null)
    if (!bid) return
    void supabase.rpc('barber_service_catalog', { p_barber: bid }).then(({ data }) => setCatalog((data as CatalogItem[]) ?? []))
  }, [bid])

  const chosen = (catalog ?? []).filter((c) => picked.includes(c.service_id))
  const minutes = chosen.reduce((s, c) => s + c.minutes, 0)
  const total = chosen.reduce((s, c) => s + Number(c.price), 0)
  const loadSlots = useMemo(() => async (d: string) => {
    if (!bid || !minutes) return []
    const { data } = await supabase.rpc('get_available_slots', { p_barber: bid, p_date: d, p_minutes: minutes })
    return ((data as { slot_start: string }[]) ?? []).map((r) => r.slot_start)
  }, [bid, minutes])
  useEffect(() => setSlot(null), [minutes])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const errs = clean<'name' | 'phone' | 'client' | 'services' | 'slot'>({
      client: !client && !isNew ? 'Busca al cliente o toca “Cliente nuevo”' : '',
      name: isNew ? personName(name) : '',
      phone: isNew ? phoneBO(phone) : '',
      services: picked.length ? '' : 'Elige al menos un servicio',
      slot: slot ? '' : 'Elige el día y la hora',
    })
    setErrors(errs)
    if (!isValid(errs)) return focusFirstError()
    setBusy(true)
    const { data, error } = await supabase.rpc('staff_book', {
      p_barber: bid, p_start: slot, p_service_ids: picked,
      p_name: isNew ? name.trim() : null, p_phone: isNew ? phone : null, p_client: isNew ? null : client!.id, p_notes: notes,
    })
    setBusy(false)
    if (error) return toast(errMsg(error), true)
    toast('Cita agendada')
    setDone({ id: data as string, start: slot!, who: isNew ? name.trim() : client!.full_name, phone: isNew ? phone : client!.phone })
  }

  if (done) {
    const barber = barbers.find((b) => b.id === bid)?.full_name ?? ''
    const msg = `Hola ${done.who.split(' ')[0]}, tu cita en ${settings?.name ?? 'la barbería'} quedó agendada para el ${dateTimeLabel(done.start)} con ${barber.split(' ')[0]}. Aquí puedes verla, cambiarla o cancelarla: ${window.location.origin}/reserva/${done.id}`
    return (
      <Modal title="Cita agendada" onClose={onDone}>
        <Alert tone="ok"><b>{cap(dateTimeLabel(done.start))}</b> con {barber}. {done.who}.</Alert>
        {done.phone && <a className="btn primary block" href={waLink(done.phone, msg)} target="_blank" rel="noreferrer"><IconChat size={20} />Enviar confirmación por WhatsApp</a>}
        <button className="btn block" onClick={onDone}>Listo</button>
      </Modal>
    )
  }

  return (
    <Modal title="Agendar una cita" onClose={onClose}>
      <form className="stack" onSubmit={save} noValidate>
        <section className="stack tight">
          <h3>Cliente</h3>
          {client ? (
            <div className="item panel" style={{ padding: '10px 12px' }}>
              <span className="monogram" aria-hidden>{initials(client.full_name)}</span>
              <span className="grow"><span className="title">{client.full_name}</span><span className="sub" style={{ display: 'block' }}>{client.phone ?? ''}</span></span>
              <button type="button" className="btn small ghost" onClick={() => setClient(null)}>Cambiar</button>
            </div>
          ) : isNew ? (
            <>
              <div className="field-pair">
                <Field label="Nombre" error={errors.name}><input value={name} onChange={(e) => { setName(e.target.value); setErrors({ ...errors, name: '' }) }} autoComplete="off" /></Field>
                <Field label="Celular" error={errors.phone}><input value={phone} inputMode="tel" placeholder="70012345" onChange={(e) => { setPhone(e.target.value); setErrors({ ...errors, phone: '' }) }} /></Field>
              </div>
              <button type="button" className="btn small ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setIsNew(false)}>Buscar uno que ya existe</button>
            </>
          ) : (
            <>
              <Field label="Buscar por nombre o celular" error={errors.client}>
                <input value={q} onChange={(e) => { setQ(e.target.value); setErrors({ ...errors, client: '' }) }} placeholder="Ej.: Juan o 700" autoComplete="off" />
              </Field>
              {found.length > 0 && (
                <div className="list">
                  {found.map((c) => (
                    <button key={c.id} type="button" className="item" onClick={() => { setClient({ id: c.id, full_name: c.full_name, phone: c.phone }); setQ('') }}>
                      <span className="monogram" aria-hidden>{initials(c.full_name)}</span>
                      <span className="grow"><span className="title">{c.full_name}</span><span className="sub" style={{ display: 'block' }}>{c.phone} · {c.visits} {Number(c.visits) === 1 ? 'visita' : 'visitas'}</span></span>
                    </button>
                  ))}
                </div>
              )}
              <button type="button" className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => { setIsNew(true); setName(q.match(/\d/) ? '' : q); setPhone(q.match(/\d/) ? q : '') }}>+ Cliente nuevo</button>
            </>
          )}
        </section>

        {!lockBarber && barbers.length > 1 && (
          <Field label="Barbero">
            <select value={bid} onChange={(e) => setBid(e.target.value)}>
              {barbers.map((b) => <option key={b.id} value={b.id}>{b.full_name}</option>)}
            </select>
          </Field>
        )}

        <section className="stack tight">
          <h3>Servicios</h3>
          {!catalog ? <Spinner rows={1} /> : (
            <div className="seg" style={{ flexWrap: 'wrap' }}>
              {catalog.map((c) => {
                const on = picked.includes(c.service_id)
                return (
                  <button key={c.service_id} type="button" className={`chip ${on ? 'on' : ''}`} aria-pressed={on}
                    onClick={() => { setErrors({ ...errors, services: '' }); setPicked(on ? picked.filter((x) => x !== c.service_id) : [...picked, c.service_id]) }}>
                    {on && <IconCheck size={16} />}{c.name} · {money(c.price)}
                  </button>
                )
              })}
            </div>
          )}
          {errors.services && <GroupError>{errors.services}</GroupError>}
          {minutes > 0 && <p className="muted small">Unos {mins(minutes)} · {money(total)}</p>}
        </section>

        {minutes > 0 && (
          <section className="stack tight">
            <h3>Día y hora</h3>
            <SlotPicker load={loadSlots} reloadKey={`${bid}-${minutes}`} value={slot} onPick={(s) => { setSlot(s); setErrors({ ...errors, slot: '' }) }} maxDays={settings?.max_days_ahead ?? 30} />
            {errors.slot && <GroupError>{errors.slot}</GroupError>}
          </section>
        )}

        <Field label="Nota (opcional)" hint="Solo la ve el equipo. Ej.: viene con su hijo."><input value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} /></Field>
        <button className="btn primary block" disabled={busy}>{busy ? 'Agendando…' : slot ? `Agendar ${cap(dateTimeLabel(slot))}` : 'Agendar'}</button>
      </form>
    </Modal>
  )
}

/** B. Cambiar la hora de una cita (recepción también puede cambiar de barbero) */
export function MoveModal({ a, barbers, canChangeBarber, onClose, onDone }: {
  a: { id: string; barber_id: string; starts_at: string; client: string | null; phone: string | null }
  barbers: Profile[]; canChangeBarber: boolean; onClose: () => void; onDone: () => void
}) {
  const { settings } = useAuth()
  const toast = useToast()
  const [bid, setBid] = useState(a.barber_id)
  const [slot, setSlot] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [moved, setMoved] = useState<string | null>(null)
  const loadSlots = useMemo(() => async (d: string) => {
    const { data } = await supabase.rpc('slots_for_move', { p_appointment: a.id, p_date: d, p_barber: bid })
    return ((data as { slot_start: string }[]) ?? []).map((r) => r.slot_start)
  }, [a.id, bid])
  useEffect(() => setSlot(null), [bid])

  const save = async () => {
    if (!slot) return toast('Elige la nueva hora', true)
    setBusy(true)
    const { error } = await supabase.rpc('reschedule_booking', { p_appointment: a.id, p_new_start: slot, p_barber: bid !== a.barber_id ? bid : null })
    setBusy(false)
    if (error) return toast(errMsg(error), true)
    toast('Cita cambiada')
    setMoved(slot)
  }

  if (moved) {
    const barber = barbers.find((b) => b.id === bid)?.full_name ?? ''
    const msg = `Hola ${(a.client ?? '').split(' ')[0]}, tu cita en ${settings?.name ?? 'la barbería'} cambió: ahora es el ${dateTimeLabel(moved)} con ${barber.split(' ')[0]}. Detalle: ${window.location.origin}/reserva/${a.id}`
    return (
      <Modal title="Cita cambiada" onClose={onDone}>
        <Alert tone="ok">Ahora es <b>{dateTimeLabel(moved)}</b> con {barber}.</Alert>
        {a.phone && <a className="btn primary block" href={waLink(a.phone, msg)} target="_blank" rel="noreferrer"><IconChat size={20} />Avisar al cliente por WhatsApp</a>}
        <button className="btn block" onClick={onDone}>Listo</button>
      </Modal>
    )
  }

  return (
    <Modal title={`Cambiar la cita de ${(a.client ?? 'cliente').split(' ')[0]}`} onClose={onClose}>
      <p className="ink2 small">Ahora: {cap(dateTimeLabel(a.starts_at))}. Elige la nueva hora; el cliente recibe de nuevo su recordatorio.</p>
      {canChangeBarber && barbers.length > 1 && (
        <Field label="Barbero">
          <select value={bid} onChange={(e) => setBid(e.target.value)}>
            {barbers.map((b) => <option key={b.id} value={b.id}>{b.full_name}</option>)}
          </select>
        </Field>
      )}
      <SlotPicker load={loadSlots} reloadKey={bid} value={slot} onPick={setSlot} maxDays={settings?.max_days_ahead ?? 30} />
      <button className="btn primary block" disabled={busy || !slot} onClick={() => void save()}>{busy ? 'Guardando…' : slot ? `Pasar a ${cap(dateTimeLabel(slot))}` : 'Elige la nueva hora'}</button>
    </Modal>
  )
}

/** Mensaje de recordatorio por WhatsApp para una cita */
export const reminderText = (shop: string, client: string | null, startsAt: string, barber: string, id: string) =>
  `Hola ${(client ?? '').split(' ')[0]}, te recordamos tu cita en ${shop} el ${dateTimeLabel(startsAt)} con ${barber.split(' ')[0]}. Si necesitas cambiarla o cancelarla: ${window.location.origin}/reserva/${id}`
