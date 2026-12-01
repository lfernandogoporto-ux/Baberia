import { useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { supabase, errMsg } from '../../lib/supabase'
import { useAuth } from '../../lib/auth'
import type { AttendanceDay, DayRow, IncomeRow, Status } from '../../lib/types'
import { STATUS_LABEL, hm } from '../../components/attendance'
import { addDays, cap, dayLabel, dayRange, money, time, todayStr } from '../../lib/format'
import { Empty, Spinner, StatusBadge, initials, useToast } from '../../components/ui'
import {
  IconAlert, IconArrowRight, IconBox, IconCalendar, IconCash, IconChart, IconCheck, IconChevronRight, IconClock,
  IconPeople, IconQueue, IconScissors, IconShop, IconStar, IconUser, IconWallet,
} from '../../components/icons'

interface TodayAppt {
  id: string; starts_at: string; status: Status; source: 'reservation' | 'walk_in'; total_price: number; barber_id: string
  clients: { full_name: string } | null
  appointment_items: { name: string }[]
}
interface MonthAppt { status: Status; source: 'reservation' | 'walk_in'; appointment_items: { name: string; price: number }[] }
interface Finance { services_income: number; products_income: number; purchases: number; expenses: number; profit: number }
interface Data {
  days: DayRow[]
  ranking: IncomeRow[]
  finance: Finance | null
  today: TodayAppt[]
  month: MonthAppt[]
  barbers: { id: string; full_name: string }[]
  noSchedule: { id: string; full_name: string }[]
  toVerify: number
  lowStock: { name: string; stock: number; min_stock: number; unit: string }[]
  waiting: number
  newClients: number
  totalClients: number
  closedToday: boolean
  rating: { value: number | null; count: number }
  attendance: AttendanceDay[] | null
}

const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null)

/** Variación contra el periodo anterior: flecha + porcentaje, nunca solo color */
function Delta({ now, before, label }: { now: number; before: number; label: string }) {
  const p = pct(now, before)
  if (p === null) return <span className="kpi-delta muted">{now > 0 ? `Sin datos ${label}` : '—'}</span>
  const cls = p > 0 ? 'up' : p < 0 ? 'down' : ''
  return <span className={`kpi-delta ${cls}`}>{p > 0 ? '▲' : p < 0 ? '▼' : '='} {Math.abs(p)}% {label}</span>
}

function Kpi({ icon: Icon, label, value, children, to }: { icon: ComponentType<{ size?: number }>; label: string; value: ReactNode; children?: ReactNode; to?: string }) {
  const body = (
    <>
      <span className="kpi-top"><span className="kpi-icon"><Icon size={19} /></span>{label}</span>
      <b className="kpi-value">{value}</b>
      {children && <span className="kpi-foot">{children}</span>}
    </>
  )
  return to ? <Link to={to} className="kpi">{body}</Link> : <div className="kpi">{body}</div>
}

/** Panel del administrador: lo más importante del negocio de un vistazo */
export default function Dashboard() {
  const { isAdmin, profile, settings, loading } = useAuth()
  const toast = useToast()
  const [d, setD] = useState<Data | null>(null)
  const today = todayStr()
  const monthStart = `${today.slice(0, 7)}-01`

  const load = useCallback(async () => {
    const t = dayRange(today)
    const m = dayRange(monthStart)
    const [days, ranking, finance, todayA, monthA, barbers, hours, verify, products, queue, newC, allC, closing, shop, att] = await Promise.all([
      supabase.rpc('income_by_day', { p_from: addDays(today, -59), p_to: today }),
      supabase.rpc('income_summary', { p_from: monthStart, p_to: today }),
      supabase.rpc('finance_summary', { p_from: monthStart, p_to: today }),
      supabase.from('appointments').select('id,starts_at,status,source,total_price,barber_id,clients(full_name),appointment_items(name)')
        .gte('starts_at', t.from).lt('starts_at', t.to).not('status', 'in', '(held,cancelled)').order('starts_at'),
      supabase.from('appointments').select('status,source,appointment_items(name,price)')
        .gte('starts_at', m.from).lt('starts_at', t.to).neq('status', 'held').limit(5000),
      supabase.from('profiles').select('id,full_name').eq('is_barber', true).eq('active', true).order('full_name'),
      supabase.from('working_hours').select('barber_id'),
      supabase.from('payments').select('id', { count: 'exact', head: true }).eq('status', 'to_verify'),
      supabase.from('products').select('name,stock,min_stock,unit').eq('active', true),
      supabase.from('queue_entries').select('id', { count: 'exact', head: true }).eq('status', 'waiting'),
      supabase.from('clients').select('id', { count: 'exact', head: true }).gte('created_at', m.from),
      supabase.from('clients').select('id', { count: 'exact', head: true }),
      supabase.from('cash_closings').select('day').eq('day', today).maybeSingle(),
      supabase.rpc('shop_public'),
      settings?.attendance_enabled ? supabase.rpc('attendance_report', { p_from: today, p_to: today }) : Promise.resolve({ data: null, error: null }),
    ])
    const err = [days, ranking, finance, todayA, monthA, barbers].find((r) => r.error)?.error
    if (err) toast(errMsg(err), true)
    const withHours = new Set(((hours.data ?? []) as { barber_id: string }[]).map((h) => h.barber_id))
    const bs = (barbers.data ?? []) as { id: string; full_name: string }[]
    const sp = shop.data as { rating: number | null; ratings_count: number } | null
    setD({
      days: (days.data as DayRow[]) ?? [],
      ranking: (ranking.data as IncomeRow[]) ?? [],
      finance: (finance.data as Finance | null) ?? null,
      today: (todayA.data as unknown as TodayAppt[]) ?? [],
      month: (monthA.data as unknown as MonthAppt[]) ?? [],
      barbers: bs,
      noSchedule: bs.filter((b) => !withHours.has(b.id)),
      toVerify: verify.count ?? 0,
      lowStock: ((products.data ?? []) as Data['lowStock']).filter((p) => Number(p.stock) <= Number(p.min_stock)),
      waiting: queue.count ?? 0,
      newClients: newC.count ?? 0,
      totalClients: allC.count ?? 0,
      closedToday: !!closing.data,
      rating: { value: sp?.rating ?? null, count: sp?.ratings_count ?? 0 },
      attendance: (att.data as AttendanceDay[] | null) ?? null,
    })
  }, [today, monthStart, toast, settings?.attendance_enabled])

  useEffect(() => { void load() }, [load])
  // Se mantiene al día solo: cambios en citas, pagos o fila recargan el panel
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 800) }
    const ch = supabase.channel('admin-dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'appointments' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'queue_entries' }, later)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'attendance' }, later)
      .subscribe()
    return () => { clearTimeout(timer); void supabase.removeChannel(ch) }
  }, [load])

  const stats = useMemo(() => {
    if (!d) return null
    const byDay = new Map(d.days.map((r) => [r.day, r]))
    const sumRange = (from: string, to: string) => {
      let total = 0, cuts = 0
      for (let x = from; x <= to; x = addDays(x, 1)) { const r = byDay.get(x); if (r) { total += Number(r.total); cuts += Number(r.cuts) } }
      return { total, cuts }
    }
    const dayN = Number(today.slice(8))
    const prevMonthStart = (() => { const x = new Date(`${monthStart}T12:00:00Z`); x.setUTCMonth(x.getUTCMonth() - 1); return x.toISOString().slice(0, 10) })()
    const month = sumRange(monthStart, today)
    const prevMonth = sumRange(prevMonthStart, addDays(prevMonthStart, dayN - 1)) // mismo tramo del mes pasado
    const todayR = sumRange(today, today)
    const lastWeek = sumRange(addDays(today, -7), addDays(today, -7)) // mismo día de la semana pasada
    const chart = Array.from({ length: 30 }, (_, i) => {
      const day = addDays(today, i - 29)
      const r = byDay.get(day)
      return { day, total: Number(r?.total ?? 0), cuts: Number(r?.cuts ?? 0) }
    })

    const services = new Map<string, { n: number; total: number }>()
    let completed = 0, noShow = 0, reservations = 0, walkIns = 0
    d.month.forEach((a) => {
      if (a.status === 'no_show') noShow++
      if (a.status === 'completed') {
        completed++
        if (a.source === 'walk_in') walkIns++; else reservations++
        a.appointment_items.forEach((it) => {
          const s = services.get(it.name) ?? { n: 0, total: 0 }
          s.n++; s.total += Number(it.price)
          services.set(it.name, s)
        })
      }
    })
    const topServices = [...services.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.n - a.n).slice(0, 6)
    const todayDone = d.today.filter((a) => a.status === 'completed').length
    const todayLeft = d.today.filter((a) => ['pending', 'confirmed', 'in_progress'].includes(a.status)).length
    return {
      month, prevMonth, todayR, lastWeek, chart, topServices, completed, noShow, reservations, walkIns,
      noShowRate: completed + noShow ? Math.round((noShow / (completed + noShow)) * 100) : 0,
      avgTicket: month.cuts ? month.total / month.cuts : 0,
      todayDone, todayLeft,
    }
  }, [d, today, monthStart])

  if (loading) return <div className="page"><Spinner /></div>
  if (!isAdmin) return <Navigate to="/app" replace />

  const hour = Number(time(new Date().toISOString()).slice(0, 2))
  const hello = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches'
  const first = profile?.full_name.split(' ')[0] ?? ''

  // Lo que necesita atención, del más urgente al menos urgente
  const alerts: { tone: 'bad' | 'warn' | 'info'; icon: ComponentType<{ size?: number }>; text: string; to: string; cta: string }[] = []
  if (d && stats) {
    if (d.noSchedule.length) alerts.push({ tone: 'bad', icon: IconCalendar, to: '/app/equipo', cta: 'Cargar horario',
      text: `Sin horario cargado: ${d.noSchedule.map((b) => b.full_name.split(' ')[0]).join(', ')}. Los clientes no pueden reservar hasta que se cargue.` })
    const absent = (d.attendance ?? []).filter((a) => a.status === 'falta')
    const late = (d.attendance ?? []).filter((a) => a.status === 'tarde')
    if (absent.length) alerts.push({ tone: 'bad', icon: IconClock, to: '/app/asistencia', cta: 'Ver asistencia',
      text: `No llegó hoy: ${absent.map((a) => a.name.split(' ')[0]).join(', ')}.` })
    if (late.length) alerts.push({ tone: 'warn', icon: IconClock, to: '/app/asistencia', cta: 'Ver asistencia',
      text: `Llegó tarde hoy: ${late.map((a) => `${a.name.split(' ')[0]} (${hm(a.late_minutes)})`).join(', ')}.` })
    if (d.toVerify) alerts.push({ tone: 'warn', icon: IconWallet, to: '/app/caja', cta: 'Revisar',
      text: `${d.toVerify} ${d.toVerify === 1 ? 'comprobante de pago espera' : 'comprobantes de pago esperan'} verificación.` })
    if (d.waiting) alerts.push({ tone: 'warn', icon: IconQueue, to: '/app', cta: 'Ver fila',
      text: `${d.waiting} ${d.waiting === 1 ? 'persona espera' : 'personas esperan'} en la fila ahora.` })
    if (d.lowStock.length) alerts.push({ tone: 'warn', icon: IconBox, to: '/app/inventario', cta: 'Ver inventario',
      text: `Se está acabando: ${d.lowStock.slice(0, 3).map((p) => `${p.name} (${p.stock})`).join(', ')}${d.lowStock.length > 3 ? ` y ${d.lowStock.length - 3} más` : ''}.` })
    if (!d.closedToday && hour >= 18 && stats.todayDone > 0) alerts.push({ tone: 'info', icon: IconCash, to: '/app/caja', cta: 'Cerrar caja',
      text: 'La caja de hoy todavía no se cerró.' })
    const missing = [!settings?.address && 'dirección', !settings?.whatsapp && 'WhatsApp', !settings?.qr_image_path && 'QR de pago', !settings?.about && 'descripción'].filter(Boolean)
    if (missing.length) alerts.push({ tone: 'info', icon: IconShop, to: '/app/negocio', cta: 'Completar',
      text: `A la página pública le falta: ${missing.join(', ')}.` })
  }

  const maxBar = Math.max(1, ...(stats?.chart.map((c) => c.total) ?? [1]))
  const chartTotal = stats?.chart.reduce((s, c) => s + c.total, 0) ?? 0
  const maxRank = Math.max(1, ...(d?.ranking.map((r) => Number(r.total)) ?? [1]))
  const maxSvc = Math.max(1, ...(stats?.topServices.map((s) => s.n) ?? [1]))
  const barberName = (id: string) => d?.barbers.find((b) => b.id === id)?.full_name.split(' ')[0] ?? ''
  const monthName = dayLabel(today, { month: 'long' })

  return (
    <div className="page dash stack">
      <header className="dash-head">
        <div>
          <p className="muted small">{cap(dayLabel(today, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
          <h1>{hello}, {first}</h1>
        </div>
        <div className="row wrap">
          <Link className="btn small" to="/app"><IconCalendar size={18} />Agenda</Link>
          <Link className="btn small" to="/app/caja"><IconCash size={18} />Caja</Link>
          <Link className="btn small primary" to="/app/ingresos"><IconChart size={18} />Reportes</Link>
        </div>
      </header>

      {!d || !stats ? <Spinner rows={5} /> : (
        <>
          {/* Atención */}
          <section className="dash-alerts" aria-label="Para atender">
            {alerts.length === 0 ? (
              <div className="dash-alert ok"><IconCheck size={20} /><span className="grow">Todo en orden: no hay pendientes urgentes.</span></div>
            ) : alerts.map((a, i) => (
              <Link key={i} to={a.to} className={`dash-alert ${a.tone}`}>
                <a.icon size={20} />
                <span className="grow">{a.text}</span>
                <span className="dash-alert-cta">{a.cta}<IconChevronRight size={16} /></span>
              </Link>
            ))}
          </section>

          {/* Cifras clave */}
          <section className="kpis" aria-label="Cifras clave">
            <Kpi icon={IconCash} label="Cobrado hoy" value={money(stats.todayR.total)} to="/app/caja">
              <Delta now={stats.todayR.total} before={stats.lastWeek.total} label="vs. mismo día semana pasada" />
            </Kpi>
            <Kpi icon={IconChart} label={`Ingresos de ${monthName}`} value={money(stats.month.total)} to="/app/ingresos">
              <Delta now={stats.month.total} before={stats.prevMonth.total} label="vs. mes pasado a esta fecha" />
            </Kpi>
            <Kpi icon={IconWallet} label="Ganancia del mes" value={d.finance ? money(d.finance.profit) : '—'} to="/app/caja">
              <span className="muted">Antes de pagar al equipo · gastos {money(d.finance?.expenses ?? 0)}</span>
            </Kpi>
            <Kpi icon={IconScissors} label="Citas de hoy" value={d.today.length} to="/app">
              <span className="muted">{stats.todayDone} {stats.todayDone === 1 ? 'terminada' : 'terminadas'} · {stats.todayLeft} por atender</span>
            </Kpi>
            <Kpi icon={IconUser} label="Ticket promedio" value={money(stats.avgTicket)}>
              <span className="muted">{stats.month.cuts} cortes cobrados este mes</span>
            </Kpi>
            <Kpi icon={IconPeople} label="Clientes nuevos del mes" value={d.newClients} to="/app/clientes">
              <span className="muted">{d.totalClients} clientes en total</span>
            </Kpi>
          </section>

          {/* Equipo hoy */}
          {d.attendance && d.attendance.length > 0 && (
            <section className="panel stack tight">
              <div className="row between"><h2>Equipo hoy</h2><Link to="/app/asistencia" className="small">Asistencia</Link></div>
              <div className="att-chips">
                {d.attendance.map((a) => {
                  const [label, tone] = STATUS_LABEL[a.status]
                  return (
                    <span key={a.staff_id} className="att-chip">
                      <span className="coin-mono sm" aria-hidden style={{ width: 32, height: 32, fontSize: '0.85rem' }}>{initials(a.name)}</span>
                      <span>
                        <b>{a.name.split(' ')[0]}</b>
                        <small className="muted">{a.is_open ? `En el local desde ${time(a.first_in!)}` : a.first_in ? `Llegó ${time(a.first_in)}${a.last_out ? `, salió ${time(a.last_out)}` : ''}` : a.sched_start ? `Entra ${a.sched_start.slice(0, 5)}` : ''}</small>
                      </span>
                      <span className={`badge ${tone}`}>{label}{a.status === 'tarde' ? ` ${hm(a.late_minutes)}` : ''}</span>
                    </span>
                  )
                })}
              </div>
            </section>
          )}

          {/* Gráfico */}
          <section className="panel stack dash-chart">
            <div className="row between wrap">
              <div>
                <h2>Ingresos de los últimos 30 días</h2>
                <p className="muted small">Cortes cobrados por día. Pasa el dedo o el mouse por una barra para ver el detalle.</p>
              </div>
              <b className="dash-big">{money(chartTotal)}</b>
            </div>
            {chartTotal === 0 ? (
              <Empty icon={<IconChart size={28} />} title="Aún no hay cortes cobrados en estos 30 días">Cuando se termine y cobre un corte en la agenda, aparece aquí.</Empty>
            ) : (
              <>
                <div className="dash-plot">
                  <span className="dash-grid" style={{ bottom: '100%' }}><i>{money(maxBar)}</i></span>
                  <span className="dash-grid" style={{ bottom: '50%' }}><i>{money(maxBar / 2)}</i></span>
                  <div className="bars dash-bars" role="img" aria-label={`Ingresos por día de los últimos 30 días, total ${money(chartTotal)}, día más alto ${money(maxBar)}`}>
                    {stats.chart.map((c) => (
                      <div key={c.day} className={`bar ${c.day === today ? 'is-today' : ''}`} tabIndex={0}
                        style={{ height: `${(c.total / maxBar) * 100}%` }}
                        data-tip={`${dayLabel(c.day, { weekday: 'short', day: 'numeric', month: 'short' })}: ${money(c.total)} · ${c.cuts} ${c.cuts === 1 ? 'corte' : 'cortes'}`} />
                    ))}
                  </div>
                </div>
                <div className="row between muted small"><span>{dayLabel(stats.chart[0].day, { day: 'numeric', month: 'short' })}</span><span>Hoy</span></div>
              </>
            )}
          </section>

          <div className="dash-cols">
            {/* Agenda de hoy */}
            <section className="panel stack">
              <div className="row between"><h2>Agenda de hoy</h2><Link to="/app" className="small">Abrir agenda</Link></div>
              {d.today.length === 0 ? (
                <Empty icon={<IconCalendar size={28} />} title="No hay citas para hoy" />
              ) : (
                <div className="dash-list">
                  {d.today.slice(0, 8).map((a) => (
                    <div key={a.id} className="dash-row">
                      <b className="num dash-time">{time(a.starts_at)}</b>
                      <span className="grow" style={{ minWidth: 0 }}>
                        <span className="title" style={{ display: 'block' }}>{a.clients?.full_name ?? 'Cliente sin nombre'}</span>
                        <span className="muted small">{a.appointment_items.map((i) => i.name).join(' + ')} · {barberName(a.barber_id)}{a.source === 'walk_in' ? ' · sin reserva' : ''}</span>
                      </span>
                      <StatusBadge status={a.status} />
                    </div>
                  ))}
                  {d.today.length > 8 && <p className="muted small">y {d.today.length - 8} más en la agenda.</p>}
                </div>
              )}
            </section>

            {/* Ranking del equipo */}
            <section className="panel stack">
              <div className="row between"><h2>Equipo en {monthName}</h2><Link to="/app/ingresos" className="small">Ver detalle</Link></div>
              {d.ranking.length === 0 ? (
                <Empty icon={<IconPeople size={28} />} title="Todavía no hay cortes cobrados este mes" />
              ) : (
                <div className="dash-list">
                  {d.ranking.map((r, i) => (
                    <div key={r.barber_id} className="dash-rank">
                      <span className="coin-mono sm" aria-hidden style={{ width: 40, height: 40, fontSize: '1rem' }}>{initials(r.barber_name)}</span>
                      <span className="grow stack tight" style={{ gap: 6, minWidth: 0 }}>
                        <span className="row between"><span className="title">{i === 0 && d.ranking.length > 1 ? '★ ' : ''}{r.barber_name}</span><b className="num">{money(r.total)}</b></span>
                        <span className="hbar"><i style={{ transform: `scaleX(${Number(r.total) / maxRank})` }} /></span>
                        <span className="muted small">{r.cuts} {Number(r.cuts) === 1 ? 'corte' : 'cortes'} · {r.reservation_cuts} con reserva · {r.walk_in_cuts} sin reserva</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Servicios más pedidos */}
            <section className="panel stack">
              <h2>Lo más pedido en {monthName}</h2>
              {stats.topServices.length === 0 ? (
                <Empty icon={<IconScissors size={28} />} title="Sin servicios terminados este mes" />
              ) : (
                <div className="dash-list">
                  {stats.topServices.map((s) => (
                    <div key={s.name} className="stack tight" style={{ gap: 6 }}>
                      <span className="row between small"><span className="title">{s.name}</span><span className="ink2"><b className="num">{s.n}</b> · {money(s.total)}</span></span>
                      <span className="hbar"><i style={{ transform: `scaleX(${s.n / maxSvc})` }} /></span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Resumen del mes */}
            <section className="panel stack">
              <div className="row between"><h2>Resumen de {monthName}</h2><Link to="/app/caja" className="small">Finanzas</Link></div>
              <dl className="dash-dl">
                <div><dt>Cobrado por cortes</dt><dd>{money(d.finance?.services_income ?? 0)}</dd></div>
                <div><dt>Venta de productos</dt><dd>{money(d.finance?.products_income ?? 0)}</dd></div>
                <div><dt>Gastos</dt><dd>− {money(d.finance?.expenses ?? 0)}</dd></div>
                <div><dt>Compra de productos</dt><dd>− {money(d.finance?.purchases ?? 0)}</dd></div>
                <div className="strong"><dt>Ganancia antes del equipo</dt><dd>{money(d.finance?.profit ?? 0)}</dd></div>
              </dl>
              <div className="dash-mini">
                <div><span className="muted small">Con reserva</span><b>{stats.reservations}</b></div>
                <div><span className="muted small">Sin reserva</span><b>{stats.walkIns}</b></div>
                <div>
                  <span className="muted small">No llegaron</span>
                  <b className="row" style={{ gap: 4 }}>{stats.noShowRate}%{stats.noShowRate >= 15 && <IconAlert size={16} style={{ color: 'var(--warn)' }} aria-label="Alto" />}</b>
                </div>
                <div>
                  <span className="muted small">Calificación</span>
                  <b className="row" style={{ gap: 4 }}>{d.rating.value ? <><IconStar size={16} filled style={{ color: 'var(--copper)' }} />{Number(d.rating.value).toFixed(1)}</> : '—'}</b>
                </div>
              </div>
            </section>
          </div>

          <p className="muted small row" style={{ gap: 6 }}><IconClock size={16} />Se actualiza solo cuando hay cambios en citas, pagos o la fila.</p>
          <Link to="/app/ingresos" className="btn ghost" style={{ alignSelf: 'flex-start' }}>Ver reportes completos<IconArrowRight size={18} /></Link>
        </>
      )}
    </div>
  )
}
