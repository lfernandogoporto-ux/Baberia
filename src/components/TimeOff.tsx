import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase, errMsg } from '../lib/supabase'
import { addDays, cap, dayLabel, time, todayStr } from '../lib/format'
import { Alert, Empty, Field, Spinner, useConfirm, useToast } from './ui'
import { IconCalendar, IconX } from './icons'

interface Off { id: string; starts_at: string; ends_at: string; reason: string | null }
interface Clash { id: string; starts_at: string; clients: { full_name: string; phone: string | null } | null }

const at = (d: string, t: string) => new Date(`${d}T${t}:00-04:00`).toISOString() // Bolivia, UTC-4 todo el año
const bolDay = (iso: string) => new Date(new Date(iso).getTime() - 4 * 3600e3).toISOString().slice(0, 10)

/** Días libres y permisos de un barbero: bloquean las reservas y no cuentan como falta en la asistencia */
export function TimeOff({ barberId }: { barberId: string }) {
  const toast = useToast()
  const ask = useConfirm()
  const [rows, setRows] = useState<Off[] | null>(null)
  const [kind, setKind] = useState<'dias' | 'horas'>('dias')
  const [from, setFrom] = useState(todayStr())
  const [to, setTo] = useState(todayStr())
  const [h1, setH1] = useState('09:00')
  const [h2, setH2] = useState('13:00')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [clashes, setClashes] = useState<Clash[]>([])
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('time_off').select('id,starts_at,ends_at,reason')
      .eq('barber_id', barberId).gte('ends_at', new Date().toISOString()).order('starts_at')
    if (error) toast(errMsg(error), true)
    setRows((data as Off[]) ?? [])
  }, [barberId, toast])
  useEffect(() => { void load() }, [load])

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setClashes([])
    const start = kind === 'dias' ? at(from, '00:00') : at(from, h1)
    const end = kind === 'dias' ? at(addDays(to, 1), '00:00') : at(from, h2)
    if (kind === 'dias' && to < from) return setError('El último día no puede ser antes del primero')
    if (kind === 'horas' && h2 <= h1) return setError('La hora de fin debe ser después del inicio')
    if (new Date(end) <= new Date()) return setError('Elige un momento que todavía no pasó')
    setBusy(true)
    const { error } = await supabase.from('time_off').insert({ barber_id: barberId, starts_at: start, ends_at: end, reason: reason.trim() || null })
    if (error) { setBusy(false); return setError(errMsg(error)) }
    // Citas que ya estaban reservadas en ese tiempo: hay que avisarles o moverlas
    const { data } = await supabase.from('appointments').select('id,starts_at,clients(full_name,phone)')
      .eq('barber_id', barberId).in('status', ['pending', 'confirmed']).lt('starts_at', end).gt('ends_at', start).order('starts_at')
    setBusy(false)
    setClashes((data as unknown as Clash[]) ?? [])
    setReason('')
    toast('Listo: en ese tiempo ya no se puede reservar')
    void load()
  }

  const remove = async (o: Off) => {
    if (!(await ask({ title: '¿Quitar este día libre?', body: 'Ese tiempo vuelve a estar disponible para reservar.', ok: 'Sí, quitar' }))) return
    const { error } = await supabase.from('time_off').delete().eq('id', o.id)
    if (error) return toast(errMsg(error), true)
    void load()
  }

  const label = (o: Off) => {
    const d1 = bolDay(o.starts_at)
    const d2 = bolDay(new Date(new Date(o.ends_at).getTime() - 1).toISOString())
    const whole = time(o.starts_at) === '00:00' && time(o.ends_at) === '00:00'
    if (whole) return d1 === d2 ? cap(dayLabel(d1, { weekday: 'long', day: 'numeric', month: 'long' })) : `Del ${dayLabel(d1)} al ${dayLabel(d2)}`
    return `${cap(dayLabel(d1, { weekday: 'long', day: 'numeric', month: 'long' }))}, de ${time(o.starts_at)} a ${time(o.ends_at)}`
  }

  return (
    <div className="stack">
      <p className="ink2 small">Vacaciones, un trámite, el médico o un día que el local cierra. En ese tiempo no se puede reservar y la asistencia lo cuenta como permiso, no como falta.</p>
      {rows === null ? <Spinner rows={2} /> : rows.length === 0 ? (
        <div className="panel"><Empty icon={<IconCalendar size={26} />} title="Sin días libres próximos" /></div>
      ) : (
        <div className="list">
          {rows.map((o) => (
            <div key={o.id} className="item">
              <span className="grow"><span className="title">{label(o)}</span>{o.reason && <span className="sub" style={{ display: 'block' }}>{o.reason}</span>}</span>
              <button className="btn icon ghost danger" aria-label="Quitar día libre" onClick={() => void remove(o)}><IconX size={20} /></button>
            </div>
          ))}
        </div>
      )}

      <form className="panel stack" onSubmit={add} noValidate>
        <h3>Agregar</h3>
        <div className="seg" role="tablist" aria-label="Tipo">
          <button type="button" role="tab" aria-selected={kind === 'dias'} className="chip" onClick={() => setKind('dias')}>Días completos</button>
          <button type="button" role="tab" aria-selected={kind === 'horas'} className="chip" onClick={() => setKind('horas')}>Unas horas</button>
        </div>
        {kind === 'dias' ? (
          <div className="field-pair">
            <Field label="Desde"><input type="date" value={from} min={todayStr()} onChange={(e) => { setFrom(e.target.value); if (e.target.value > to) setTo(e.target.value) }} /></Field>
            <Field label="Hasta (incluido)"><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
          </div>
        ) : (
          <div className="field-pair">
            <Field label="Día"><input type="date" value={from} min={todayStr()} onChange={(e) => setFrom(e.target.value)} /></Field>
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <Field label="De"><input type="time" value={h1} onChange={(e) => setH1(e.target.value)} /></Field>
              <Field label="A"><input type="time" value={h2} onChange={(e) => setH2(e.target.value)} /></Field>
            </div>
          </div>
        )}
        <Field label="Motivo (opcional)" hint="Solo lo ve el equipo."><input value={reason} maxLength={120} onChange={(e) => setReason(e.target.value)} placeholder="Ej.: vacaciones" /></Field>
        {error && <Alert tone="bad">{error}</Alert>}
        <button className="btn primary" disabled={busy} style={{ alignSelf: 'flex-start' }}>{busy ? 'Guardando…' : 'Agregar día libre'}</button>
      </form>

      {clashes.length > 0 && (
        <Alert tone="warn">
          <b>Ya había {clashes.length === 1 ? 'una cita' : `${clashes.length} citas`} en ese tiempo.</b> Avísales para cambiar de hora o de barbero:
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {clashes.map((c) => (
              <li key={c.id}>
                {cap(dayLabel(bolDay(c.starts_at), { weekday: 'short', day: 'numeric' }))} {time(c.starts_at)} · {c.clients?.full_name ?? 'Cliente'}
                {c.clients?.phone && <> · <a href={`https://wa.me/${c.clients.phone}`} target="_blank" rel="noreferrer">WhatsApp</a></>}
              </li>
            ))}
          </ul>
        </Alert>
      )}
    </div>
  )
}
