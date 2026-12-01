import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase, errMsg } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import type { AttendanceDay, AttendanceMode, Profile } from '../../lib/types'
import { addDays, cap, dayLabel, dayRange, time, todayStr } from '../../lib/format'
import { Alert, Empty, Field, Modal, Spinner, initials, useConfirm, useToast } from '../../components/ui'
import { QR, Scanner, canScan } from '../../components/qr'
import { STATUS_LABEL, hm, markUrl } from '../../components/attendance'
import { IconCamera, IconCheck, IconClock, IconPin, IconPlus, IconQr, IconTv, IconUpload } from '../../components/icons'

type Tab = 'hoy' | 'reporte' | 'configurar' | 'mios'

/** Para los campos de fecha y hora: Bolivia es UTC-4 todo el año */
const toInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - 4 * 3600e3).toISOString().slice(0, 16) : '')
const fromInput = (v: string) => (v ? new Date(`${v}:00-04:00`).toISOString() : null)

function StatusPill({ r }: { r: AttendanceDay }) {
  const [label, tone] = STATUS_LABEL[r.status]
  return <span className={`badge ${tone}`}>{label}{r.status === 'tarde' ? ` ${hm(r.late_minutes)}` : ''}</span>
}

const dayLine = (r: AttendanceDay) => {
  const sched = r.sched_start ? `Horario ${r.sched_start.slice(0, 5)}–${r.sched_end?.slice(0, 5)}` : 'Sin horario ese día'
  if (!r.first_in) return sched
  const out = r.is_open ? 'sigue en el local' : r.last_out ? `salió ${time(r.last_out)}` : ''
  return `Llegó ${time(r.first_in)}${out ? ` · ${out}` : ''} · ${hm(r.worked_minutes)} · ${sched}`
}

export default function Attendance() {
  const { isAdmin, settings } = useAuth()
  const [tab, setTab] = useState<Tab>(isAdmin ? 'hoy' : 'mios')
  const tabs: [Tab, string][] = isAdmin
    ? [['hoy', 'Hoy'], ['reporte', 'Reporte del mes'], ['configurar', 'Configurar']]
    : [['mios', 'Mis días']]

  return (
    <div className="page wide stack">
      <h1>Asistencia</h1>
      {!settings?.attendance_enabled ? (
        <Alert tone="info">
          El control de asistencia está apagado.{isAdmin && <> Actívalo y marca la ubicación del local en <Link to="/app/negocio">Mi negocio</Link>; después elige aquí cómo marca el equipo.</>}
        </Alert>
      ) : <MarkPanel />}
      {tabs.length > 1 && (
        <div className="tabs" role="tablist" aria-label="Sección">
          {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
        </div>
      )}
      {tab === 'hoy' && <TodayTab />}
      {tab === 'reporte' && <ReportTab />}
      {tab === 'configurar' && <ConfigTab />}
      {tab === 'mios' && <MineTab />}
    </div>
  )
}

/* ===================== Marcar ===================== */
function MarkPanel() {
  const { settings, profile, isFrontDesk } = useAuth()
  const [params] = useSearchParams()
  const nav = useNavigate()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [scan, setScan] = useState(false)
  const [mine, setMine] = useState<AttendanceDay | null | undefined>(undefined)
  const mode: AttendanceMode = settings?.attendance_mode ?? 'gps'
  const needGps = mode !== 'qr_screen' || !!settings?.attendance_require_gps

  const loadMine = useCallback(async () => {
    const { data } = await supabase.rpc('attendance_report', { p_from: todayStr(), p_to: todayStr() })
    setMine(((data as AttendanceDay[]) ?? []).find((r) => r.staff_id === profile?.id) ?? null)
  }, [profile?.id])
  useEffect(() => { void loadMine() }, [loadMine])

  const position = () => new Promise<GeolocationPosition>((ok, ko) => {
    if (!('geolocation' in navigator)) return ko(new Error('Este celular no permite usar la ubicación.'))
    navigator.geolocation.getCurrentPosition(ok, (err) => ko(new Error(err.code === 1
      ? 'Necesitamos permiso de ubicación para marcar. Actívalo en el navegador.'
      : 'No pudimos obtener tu ubicación. Intenta de nuevo cerca de una ventana.')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 })
  })

  const mark = useCallback(async (code: string | null) => {
    setMsg(null)
    setBusy(true)
    try {
      const pos = needGps ? await position() : null
      const { data, error } = await supabase.rpc('attendance_mark', { p_code: code, p_lat: pos?.coords.latitude ?? null, p_lng: pos?.coords.longitude ?? null })
      if (error) throw error
      const r = data as { action: 'in' | 'out'; late_minutes?: number }
      const at = time(new Date().toISOString())
      setMsg({ ok: true, text: r.action === 'in'
        ? `Llegada marcada a las ${at}.${r.late_minutes ? ` Llegaste ${hm(r.late_minutes)} tarde.` : ' ¡A tiempo!'}`
        : `Salida marcada a las ${at}. ¡Buen trabajo hoy!` })
      void loadMine()
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) })
    } finally {
      setBusy(false)
    }
  }, [needGps, loadMine])

  // Llegó escaneando el QR con la cámara del celular: se marca solo y se limpia la dirección
  const handled = useRef<string | null>(null)
  useEffect(() => {
    const c = params.get('c')
    if (!c || handled.current === c) return
    handled.current = c // un mismo código se procesa una sola vez
    nav('/app/asistencia', { replace: true })
    void mark(c)
  }, [params, nav, mark])

  const onScan = useCallback((text: string) => {
    setScan(false)
    let code = text
    try { code = new URL(text).searchParams.get('c') ?? text } catch { /* no era un enlace */ }
    void mark(code)
  }, [mark])

  const open = mine?.is_open
  const label = open ? 'Marcar salida' : 'Marcar llegada'

  return (
    <section className="panel stack mark-panel">
      <div className="row between wrap">
        <h2 className="row"><IconClock size={22} />{open ? 'Estás en el local' : mine?.first_in ? 'Ya saliste hoy' : 'Marca tu llegada'}</h2>
        {mine && <StatusPill r={mine} />}
      </div>
      {mine?.first_in && <p className="ink2 small">{dayLine(mine)}</p>}

      {mode === 'gps' && (
        <>
          <p className="ink2 small">Marca estando en el local (a menos de {settings?.checkin_radius_m} m). Solo se guarda la distancia al local.</p>
          <button className="btn primary block lg" disabled={busy} onClick={() => void mark(null)}><IconPin size={20} />{busy ? 'Buscando tu ubicación…' : label}</button>
        </>
      )}
      {mode !== 'gps' && (
        <>
          <p className="ink2">
            {mode === 'qr_screen'
              ? <>Escanea con la <b>cámara de tu celular</b> el QR que se ve en la pantalla del local (cambia cada 30 s).</>
              : <>Escanea con la <b>cámara de tu celular</b> el QR pegado en el local.</>}
            {needGps && ' También se revisa que estés en el local.'}
          </p>
          {busy && <p className="muted small">Marcando…</p>}
          {canScan() && <button className="btn primary block" disabled={busy} onClick={() => setScan(true)}><IconCamera size={20} />Escanear con la app</button>}
          {mode === 'qr_screen' && isFrontDesk && <Link className="btn block" to="/marcar"><IconQr size={20} />Mostrar el QR en este celular</Link>}
        </>
      )}
      {msg && <Alert tone={msg.ok ? 'ok' : 'bad'}>{msg.text}</Alert>}
      {scan && <Scanner title="Escanear QR de asistencia" hint="Apunta al QR de la pantalla o al que está pegado en el local." onResult={onScan} onClose={() => setScan(false)} />}
    </section>
  )
}

/* ===================== Hoy (administración) ===================== */
function TodayTab() {
  const toast = useToast()
  const [rows, setRows] = useState<AttendanceDay[] | null>(null)
  const [fix, setFix] = useState<{ staff: string; name: string; day: string } | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('attendance_report', { p_from: todayStr(), p_to: todayStr() })
    if (error) toast(errMsg(error), true)
    setRows((data as AttendanceDay[]) ?? [])
  }, [toast])
  useEffect(() => {
    void load()
    const ch = supabase.channel('attendance-today')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, () => void load())
      .subscribe()
    const t = setInterval(() => void load(), 60000) // las faltas aparecen solas al pasar la hora
    return () => { clearInterval(t); void supabase.removeChannel(ch) }
  }, [load])

  if (!rows) return <Spinner rows={3} />
  const count = (f: (r: AttendanceDay) => boolean) => rows.filter(f).length
  return (
    <div className="stack">
      <div className="att-sum">
        <div><span>En el local</span><b>{count((r) => r.is_open)}</b></div>
        <div><span>Llegaron tarde</span><b>{count((r) => r.status === 'tarde')}</b></div>
        <div><span>Faltan</span><b>{count((r) => r.status === 'falta')}</b></div>
        <div><span>Aún no les toca</span><b>{count((r) => r.status === 'pendiente')}</b></div>
      </div>
      {rows.length === 0 ? (
        <div className="panel"><Empty icon={<IconClock size={28} />} title="Hoy nadie tiene horario ni marcó">Carga los horarios en Equipo para ver puntualidad y faltas.</Empty></div>
      ) : (
        <div className="list">
          {rows.map((r) => (
            <div key={r.staff_id} className="item" style={{ alignItems: 'flex-start' }}>
              <span className="monogram" aria-hidden>{initials(r.name)}</span>
              <span className="grow stack tight" style={{ gap: 4, minWidth: 0 }}>
                <span className="row wrap" style={{ gap: 8 }}><span className="title">{r.name}</span><StatusPill r={r} />{r.is_open && <span className="badge teal">En el local</span>}</span>
                <span className="sub">{dayLine(r)}</span>
              </span>
              <button className="btn small ghost" onClick={() => setFix({ staff: r.staff_id, name: r.name, day: r.day })}>Corregir</button>
            </div>
          ))}
        </div>
      )}
      <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => setAdding(true)}><IconPlus size={18} />Agregar una marca a mano</button>
      {fix && <FixModal {...fix} onClose={() => setFix(null)} onDone={() => { setFix(null); void load() }} />}
      {adding && <FixModal staff="" name="" day={todayStr()} onClose={() => setAdding(false)} onDone={() => { setAdding(false); void load() }} />}
    </div>
  )
}

/* ===================== Corregir o agregar marcas ===================== */
interface Mark { id: string; check_in_at: string; check_out_at: string | null; method: string; note: string | null; auto_closed: boolean }
const METHOD: Record<string, string> = { gps: 'GPS', qr_screen: 'QR de pantalla', qr_print: 'QR impreso', manual: 'A mano' }

function FixModal({ staff, name, day, onClose, onDone }: { staff: string; name: string; day: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [marks, setMarks] = useState<Mark[] | null>(null)
  const [people, setPeople] = useState<Pick<Profile, 'id' | 'full_name'>[]>([])
  const [who, setWho] = useState(staff)
  const [edit, setEdit] = useState<{ id: string | null; in: string; out: string; note: string }>({ id: null, in: `${day}T09:00`, out: '', note: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void supabase.from('profiles').select('id,full_name').neq('role', 'client').eq('active', true).order('full_name')
      .then(({ data }) => setPeople((data as Pick<Profile, 'id' | 'full_name'>[]) ?? []))
  }, [])
  useEffect(() => {
    if (!who) return setMarks([])
    const { from, to } = dayRange(day)
    void supabase.from('attendance').select('id,check_in_at,check_out_at,method,note,auto_closed').eq('staff_id', who)
      .gte('check_in_at', from).lt('check_in_at', to).order('check_in_at')
      .then(({ data }) => setMarks((data as Mark[]) ?? []))
  }, [who, day])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!who) return setError('Elige a la persona')
    if (edit.note.trim().length < 3) return setError('Escribe el motivo: queda guardado junto a la corrección')
    setBusy(true)
    const p = { p_in: fromInput(edit.in), p_out: fromInput(edit.out), p_note: edit.note.trim() }
    const { error } = edit.id
      ? await supabase.rpc('attendance_fix', { p_id: edit.id, ...p })
      : await supabase.rpc('attendance_add', { p_staff: who, ...p })
    setBusy(false)
    if (error) return setError(errMsg(error))
    toast(edit.id ? 'Marca corregida' : 'Marca agregada')
    onDone()
  }

  return (
    <Modal title={name ? `Asistencia de ${name.split(' ')[0]}` : 'Agregar una marca'} onClose={onClose}>
      <p className="muted small">{cap(dayLabel(day, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
      {!staff && (
        <Field label="Persona">
          <select value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Elige…</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </Field>
      )}
      {marks === null ? <Spinner rows={1} /> : marks.length > 0 && (
        <div className="list">
          {marks.map((m) => (
            <button key={m.id} type="button" className="item" aria-pressed={edit.id === m.id}
              onClick={() => setEdit({ id: m.id, in: toInput(m.check_in_at), out: toInput(m.check_out_at), note: '' })}>
              <span className="grow">
                <span className="title">{time(m.check_in_at)} a {m.check_out_at ? time(m.check_out_at) : 'ahora'}</span>
                <span className="sub" style={{ display: 'block' }}>{METHOD[m.method] ?? m.method}{m.auto_closed ? ' · salida cerrada sola' : ''}{m.note ? ` · “${m.note}”` : ''}</span>
              </span>
              <span className="small" style={{ color: 'var(--teal)' }}>Editar</span>
            </button>
          ))}
        </div>
      )}
      <form className="stack" onSubmit={save} noValidate>
        <h3>{edit.id ? 'Corregir esta marca' : 'Nueva marca'}</h3>
        <div className="field-pair">
          <Field label="Llegada"><input type="datetime-local" value={edit.in} onChange={(e) => setEdit({ ...edit, in: e.target.value })} /></Field>
          <Field label="Salida (vacía si sigue en el local)"><input type="datetime-local" value={edit.out} onChange={(e) => setEdit({ ...edit, out: e.target.value })} /></Field>
        </div>
        <Field label="Motivo" hint="Queda guardado con tu nombre. Ej.: se le acabó la batería."><input value={edit.note} maxLength={300} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
        {error && <Alert tone="bad">{error}</Alert>}
        <div className="row">
          {edit.id && <button type="button" className="btn ghost" onClick={() => setEdit({ id: null, in: `${day}T09:00`, out: '', note: '' })}>Nueva en lugar de corregir</button>}
          <button className="btn primary grow" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        </div>
      </form>
    </Modal>
  )
}

/* ===================== Reporte del mes ===================== */
function useReport(from: string, to: string) {
  const toast = useToast()
  const [rows, setRows] = useState<AttendanceDay[] | null>(null)
  const load = useCallback(async () => {
    setRows(null)
    const { data, error } = await supabase.rpc('attendance_report', { p_from: from, p_to: to })
    if (error) toast(errMsg(error), true)
    setRows((data as AttendanceDay[]) ?? [])
  }, [from, to, toast])
  useEffect(() => { void load() }, [load])
  return { rows, load }
}

const monthRange = (m: string): [string, string] => {
  const end = new Date(`${m}-01T12:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0)
  return [`${m}-01`, end.toISOString().slice(0, 10)]
}

function summarize(rows: AttendanceDay[]) {
  const by = new Map<string, { id: string; name: string; days: number; mins: number; late: number; lateMins: number; absent: number; off: number; rows: AttendanceDay[] }>()
  rows.forEach((r) => {
    const s = by.get(r.staff_id) ?? { id: r.staff_id, name: r.name, days: 0, mins: 0, late: 0, lateMins: 0, absent: 0, off: 0, rows: [] }
    if (r.first_in) s.days++
    s.mins += r.worked_minutes
    if (r.status === 'tarde') { s.late++; s.lateMins += r.late_minutes }
    if (r.status === 'falta') s.absent++
    if (r.status === 'permiso') s.off++
    s.rows.push(r)
    by.set(r.staff_id, s)
  })
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function ReportTab() {
  const [month, setMonth] = useState(todayStr().slice(0, 7))
  const [from, to] = monthRange(month)
  const { rows, load } = useReport(from, to)
  const [open, setOpen] = useState<string | null>(null)
  const [fix, setFix] = useState<{ staff: string; name: string; day: string } | null>(null)
  const people = useMemo(() => summarize(rows ?? []), [rows])

  const download = () => {
    const head = ['Persona', 'Día', 'Horario', 'Llegada', 'Salida', 'Minutos trabajados', 'Minutos tarde', 'Estado', 'Salida cerrada sola', 'Corregida']
    const lines = (rows ?? []).slice().reverse().map((r) => [
      r.name, r.day, r.sched_start ? `${r.sched_start.slice(0, 5)}-${r.sched_end?.slice(0, 5)}` : '',
      r.first_in ? time(r.first_in) : '', r.last_out ? time(r.last_out) : '', r.worked_minutes, r.late_minutes,
      STATUS_LABEL[r.status][0], r.auto_closed ? 'sí' : '', r.edited ? 'sí' : '',
    ])
    const csv = [head, ...lines].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n')
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url; a.download = `asistencia-${month}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="stack">
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <Field label="Mes"><input type="month" value={month} max={todayStr().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /></Field>
        <button className="btn" disabled={!rows?.length} onClick={download}><IconUpload size={18} style={{ transform: 'rotate(180deg)' }} />Descargar para Excel</button>
      </div>
      {rows === null ? <Spinner rows={3} /> : people.length === 0 ? (
        <div className="panel"><Empty icon={<IconClock size={28} />} title="Sin datos de asistencia en este mes" /></div>
      ) : (
        <div className="stack tight">
          {people.map((p) => (
            <section key={p.id} className="panel stack att-person">
              <button className="att-person-head" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                <span className="monogram" aria-hidden>{initials(p.name)}</span>
                <span className="grow title">{p.name}</span>
                <span className="small" style={{ color: 'var(--teal)' }}>{open === p.id ? 'Ocultar días' : 'Ver días'}</span>
              </button>
              <dl className="att-figs">
                <div><dt>Días trabajados</dt><dd>{p.days}</dd></div>
                <div><dt>Horas</dt><dd>{hm(p.mins)}</dd></div>
                <div className={p.late ? 'warn' : ''}><dt>Tardanzas</dt><dd>{p.late}{p.late ? <small> · {hm(p.lateMins)}</small> : null}</dd></div>
                <div className={p.absent ? 'bad' : ''}><dt>Faltas</dt><dd>{p.absent}</dd></div>
                <div><dt>Permisos</dt><dd>{p.off}</dd></div>
              </dl>
              {open === p.id && (
                <div className="list">
                  {p.rows.map((r) => (
                    <div key={r.day} className="item" style={{ alignItems: 'flex-start' }}>
                      <span className="grow" style={{ minWidth: 0 }}>
                        <span className="row wrap" style={{ gap: 8 }}>
                          <span className="title">{cap(dayLabel(r.day, { weekday: 'short', day: 'numeric' }))}</span>
                          <StatusPill r={r} />
                          {r.auto_closed && <span className="badge warn">Salida cerrada sola</span>}
                          {r.edited && <span className="badge ink">Corregida</span>}
                        </span>
                        <span className="sub" style={{ display: 'block' }}>{dayLine(r)}</span>
                      </span>
                      <button className="btn small ghost" onClick={() => setFix({ staff: r.staff_id, name: r.name, day: r.day })}>Corregir</button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
      <p className="muted small">Tolerancia: se cuenta como tarde solo si pasa de los minutos que elegiste en Configurar. Los permisos se cargan como días libres del barbero.</p>
      {fix && <FixModal {...fix} onClose={() => setFix(null)} onDone={() => { setFix(null); void load() }} />}
    </div>
  )
}

/* ===================== Mis días (barberos y recepción) ===================== */
function MineTab() {
  const { rows } = useReport(addDays(todayStr(), -29), todayStr())
  const me = useMemo(() => summarize(rows ?? [])[0], [rows])
  if (!rows) return <Spinner rows={3} />
  if (!me) return <div className="panel"><Empty icon={<IconClock size={28} />} title="Sin marcas en los últimos 30 días" /></div>
  return (
    <div className="stack">
      <dl className="att-figs panel">
        <div><dt>Días trabajados</dt><dd>{me.days}</dd></div>
        <div><dt>Horas</dt><dd>{hm(me.mins)}</dd></div>
        <div className={me.late ? 'warn' : ''}><dt>Tardanzas</dt><dd>{me.late}</dd></div>
        <div className={me.absent ? 'bad' : ''}><dt>Faltas</dt><dd>{me.absent}</dd></div>
      </dl>
      <div className="list">
        {me.rows.map((r) => (
          <div key={r.day} className="item" style={{ alignItems: 'flex-start' }}>
            <span className="grow">
              <span className="row wrap" style={{ gap: 8 }}><span className="title">{cap(dayLabel(r.day, { weekday: 'long', day: 'numeric' }))}</span><StatusPill r={r} /></span>
              <span className="sub" style={{ display: 'block' }}>{dayLine(r)}</span>
            </span>
          </div>
        ))}
      </div>
      <p className="muted small">Últimos 30 días. Si algo está mal, pide al administrador que lo corrija.</p>
    </div>
  )
}

/* ===================== Configurar (administración) ===================== */
const MODES: [AttendanceMode, string, string][] = [
  ['qr_screen', 'QR en una pantalla (recomendado)', 'Una TV, tablet o celular viejo del local muestra un QR que cambia cada 30 s. Sin pantalla, recepción puede mostrarlo desde su celular. Es lo más difícil de engañar.'],
  ['qr_print', 'QR impreso', 'Un QR pegado en la pared del local, más la ubicación del celular. No necesita ninguna pantalla.'],
  ['gps', 'Solo ubicación', 'Basta con estar cerca del local. Lo más simple, pero el GPS se puede falsear con apps.'],
]

function ConfigTab() {
  const { settings, refreshSettings } = useAuth()
  const toast = useToast()
  const ask = useConfirm()
  const [mode, setMode] = useState<AttendanceMode>(settings?.attendance_mode ?? 'gps')
  const [gps, setGps] = useState(settings?.attendance_require_gps ?? true)
  const [grace, setGrace] = useState(String(settings?.attendance_grace_minutes ?? 10))
  const [keys, setKeys] = useState<{ screen_key: string; print_code: string } | null>(null)
  const [pair, setPair] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const origin = window.location.origin

  useEffect(() => {
    void supabase.rpc('attendance_admin_keys').then(({ data, error }) => {
      if (error) toast(errMsg(error), true)
      else setKeys(data as { screen_key: string; print_code: string })
    })
  }, [toast])

  const save = async () => {
    const g = Number(grace)
    if (!Number.isInteger(g) || g < 0 || g > 120) return setError('La tolerancia debe ser de 0 a 120 minutos')
    setError('')
    setBusy(true)
    const { error } = await supabase.from('shop_settings').update({ attendance_mode: mode, attendance_require_gps: gps, attendance_grace_minutes: g }).eq('id', 1)
    setBusy(false)
    if (error) return toast(errMsg(error), true)
    await refreshSettings()
    toast('Asistencia configurada')
  }

  const connect = async (e: FormEvent) => {
    e.preventDefault()
    const code = pair.replace(/\D/g, '')
    if (code.length !== 6) return toast('El código tiene 6 números', true)
    const { error } = await supabase.rpc('attendance_pair_confirm', { p_code: code })
    if (error) return toast(errMsg(error), true)
    setPair('')
    toast('Pantalla conectada: en unos segundos muestra el QR')
  }

  const rotate = async (what: 'screen' | 'print') => {
    const yes = await ask(what === 'screen'
      ? { title: '¿Desconectar todas las pantallas?', body: 'Las TV y tablets conectadas dejarán de mostrar el QR hasta que las vuelvas a conectar.', ok: 'Sí, desconectar', danger: true }
      : { title: '¿Cambiar el QR impreso?', body: 'El QR que está pegado deja de servir: tendrás que imprimir y pegar el nuevo.', ok: 'Sí, cambiarlo', danger: true })
    if (!yes) return
    const { data, error } = await supabase.rpc('attendance_rotate', { p_what: what })
    if (error) return toast(errMsg(error), true)
    setKeys(data as { screen_key: string; print_code: string })
    toast(what === 'screen' ? 'Pantallas desconectadas' : 'QR impreso cambiado')
  }

  const dirty = mode !== settings?.attendance_mode || gps !== settings?.attendance_require_gps || Number(grace) !== settings?.attendance_grace_minutes

  return (
    <div className="stack">
      {settings?.latitude == null && <Alert tone="warn">Falta marcar la ubicación del local en <Link to="/app/negocio">Mi negocio</Link> (hazlo parado dentro del local).</Alert>}

      <section className="panel stack">
        <h2>¿Cómo marca el equipo?</h2>
        <div className="mode-grid" role="radiogroup" aria-label="Forma de marcar">
          {MODES.map(([k, t, d]) => (
            <button key={k} type="button" role="radio" aria-checked={mode === k} className="pick" aria-pressed={mode === k} onClick={() => setMode(k)}>
              <span className="tick"><IconCheck size={16} strokeWidth={2.5} /></span>
              <span className="pick-title">{t}</span>
              <span className="pick-sub">{d}</span>
            </button>
          ))}
        </div>
        {mode === 'qr_screen' && (
          <label className="check-row"><input type="checkbox" checked={gps} onChange={(e) => setGps(e.target.checked)} />Además del QR, revisar que el celular esté en el local (más seguro)</label>
        )}
        <Field label="Tolerancia para llegar (minutos)" hint="Si llega dentro de estos minutos después de su hora, cuenta como a tiempo.">
          <input type="number" inputMode="numeric" min={0} max={120} value={grace} onChange={(e) => setGrace(e.target.value)} style={{ maxWidth: 160 }} />
        </Field>
        {error && <Alert tone="bad">{error}</Alert>}
        <button className="btn primary" style={{ alignSelf: 'flex-start' }} disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Guardando…' : 'Guardar'}</button>
      </section>

      {settings?.attendance_mode === 'qr_screen' && (
        <section className="panel stack">
          <h2 className="row"><IconTv size={22} />Conectar una pantalla</h2>
          <ol className="ink2 how-list">
            <li>En la TV o tablet del local abre el navegador y entra a <b>{origin.replace(/^https?:\/\//, '')}/marcar</b>.</li>
            <li>Aparece un código de 6 números. Escríbelo aquí abajo.</li>
            <li>Listo: la pantalla muestra el QR siempre. También puedes abrir <b>/pantalla</b> en la misma TV: muestra la fila y el QR juntos.</li>
          </ol>
          <form className="row wrap" onSubmit={connect} style={{ alignItems: 'flex-end' }}>
            <Field label="Código de la pantalla"><input inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={pair} onChange={(e) => setPair(e.target.value)} style={{ maxWidth: 200, fontSize: '1.3rem', letterSpacing: '0.1em' }} /></Field>
            <button className="btn primary">Conectar</button>
          </form>
          <div className="row wrap">
            <Link className="btn" to="/marcar"><IconQr size={18} />Mostrar el QR en este celular</Link>
            {keys && <a className="btn" href={`/marcar?k=${keys.screen_key}`}>Dejar este dispositivo como pantalla</a>}
            <button className="btn ghost danger" onClick={() => void rotate('screen')}>Desconectar todas las pantallas</button>
          </div>
          <details className="small ink2">
            <summary>¿Y si no tengo TV con navegador ni tablet?</summary>
            <ul className="how-list">
              <li><b>TV común (sin internet):</b> un Chromecast o Fire TV Stick, o un celular viejo conectado por cable HDMI, abre /marcar.</li>
              <li><b>Sin pantalla:</b> recepción o tú abren “Mostrar el QR en este celular” y el barbero lo escanea al llegar.</li>
              <li><b>Nada de eso:</b> cambia a “QR impreso”: se pega en la pared y además se revisa la ubicación.</li>
            </ul>
          </details>
        </section>
      )}

      {settings?.attendance_mode === 'qr_print' && keys && (
        <section className="panel stack">
          <h2 className="row"><IconQr size={22} />QR para imprimir</h2>
          <p className="ink2 small">Imprímelo y pégalo dentro del local, donde no se vea desde la calle. Para marcar también se revisa la ubicación del celular.</p>
          <div className="print-qr" style={{ alignSelf: 'center' }}>
            <QR value={markUrl(keys.print_code)} size={240} label="QR de asistencia para imprimir" />
            <b>Asistencia del equipo</b>
            <span className="muted small">Escanea con la cámara de tu celular</span>
          </div>
          <div className="row wrap">
            <button className="btn primary" onClick={() => {
              document.body.classList.add('print-only-qr')
              window.print()
              document.body.classList.remove('print-only-qr')
            }}>Imprimir</button>
            <button className="btn ghost danger" onClick={() => void rotate('print')}>Cambiar el QR (si alguien lo fotografió)</button>
          </div>
        </section>
      )}

      <p className="muted small">La ubicación, el radio y el encendido del control están en <Link to="/app/negocio">Mi negocio</Link>. Los horarios de cada uno, en <Link to="/app/equipo">Equipo</Link>.</p>
    </div>
  )
}
