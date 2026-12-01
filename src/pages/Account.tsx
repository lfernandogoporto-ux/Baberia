import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase, errMsg } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import type { CardInfo, Status } from '../lib/types'
import { dateTimeLabel, money } from '../lib/format'
import { Alert, Empty, Spinner, StatusBadge, initials } from '../components/ui'
import { AuthForm } from '../components/AuthForm'
import { ProfileForm } from '../components/ProfileForm'
import { QR } from '../components/qr'
import { enableAccountPush, pushBlocked, pushStatus, pushSupported } from '../lib/push'
import { AuthShell, SiteHeader, usePageTitle } from '../components/site'
import { IconBell, IconCalendar, IconChevronRight, IconStar } from '../components/icons'

interface Row { id: string; starts_at: string; status: Status; total_price: number; barber: string; barber_id: string; services: string; service_ids?: string[] | null; stars?: number | null }
interface AccountData {
  shop: string
  profile: { full_name: string; phone: string | null; email: string; role: string }
  client: { id: string; full_name: string; phone: string | null; card_token: string } | null
  upcoming: Row[]
  past: Row[]
  card: CardInfo | null
}
type Tab = 'reservas' | 'historial' | 'tarjeta' | 'datos'

function Rows({ rows, repeat = false }: { rows: Row[]; repeat?: boolean }) {
  return (
    <div className="list">
      {rows.map((r) => (
        <div key={r.id} className="item" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 8 }}>
          <Link to={`/reserva/${r.id}`} className="row" style={{ textDecoration: 'none', color: 'inherit', width: '100%', alignItems: 'flex-start' }}>
            <span className="grow stack tight">
              <span className="row between"><span className="title">{dateTimeLabel(r.starts_at)}</span><StatusBadge status={r.status} /></span>
              <span className="sub">{r.services} con {r.barber}, {money(r.total_price)}</span>
              {r.stars ? <span className="row" style={{ gap: 2, color: 'var(--copper)' }} aria-label={`${r.stars} estrellas`}>{Array.from({ length: r.stars }, (_, i) => <IconStar key={i} size={14} filled />)}</span> : null}
            </span>
            <IconChevronRight className="muted" />
          </Link>
          {repeat && r.status === 'completed' && !!r.service_ids?.length && (
            <Link className="btn small" to={`/reservar?barbero=${r.barber_id}&servicios=${r.service_ids.join(',')}`}>Repetir este corte</Link>
          )}
        </div>
      ))}
    </div>
  )
}

/** /cuenta: cuenta del cliente (reservas, historial, tarjeta y datos) */
export default function Account() {
  const { session, profile, loading, isStaff } = useAuth()
  const nav = useNavigate()
  const [data, setData] = useState<AccountData | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<Tab>('reservas')
  usePageTitle('Mi cuenta')
  const [push, setPush] = useState<'on' | 'off' | 'na'>('na')
  const [pushMsg, setPushMsg] = useState('')
  useEffect(() => {
    if (!session || !pushSupported()) return
    void pushStatus().then((s) => setPush(s.account ? 'on' : 'off'))
  }, [session])
  const activatePush = async () => {
    setPushMsg('')
    try { await enableAccountPush(); setPush('on') } catch (e) { setPushMsg(errMsg(e)) }
  }

  const load = useCallback(async () => {
    if (!session) return setData(null)
    const { data, error } = await supabase.rpc('my_account')
    if (error) setError(errMsg(error))
    setData(data as AccountData)
  }, [session])
  useEffect(() => { void load() }, [load])

  const shell = (body: ReactNode) => <div className="site"><SiteHeader /><main className="wrap page-pad">{body}</main></div>
  if (loading) return shell(<Spinner rows={3} />)

  if (!session) {
    return (
      <AuthShell
        title="Mi cuenta"
        lead="Mira tus reservas, tu historial y tu tarjeta de sellos en un solo lugar."
        points={['Tus próximas citas y el historial de cortes', 'Tu tarjeta de sellos siempre a mano', 'Repite tu corte favorito con un toque']}
      >
        <AuthForm audience="client" onDone={() => void load()} />
        <p className="muted small center">No necesitas cuenta para reservar. <Link to="/reservar">Reservar sin cuenta</Link></p>
      </AuthShell>
    )
  }

  if (isStaff) {
    return (
      shell(<div className="stack" style={{ maxWidth: 560 }}>
        <h1>Hola, {profile?.full_name.split(' ')[0]}</h1>
        <Alert tone="info">Tu cuenta es del equipo de la barbería.</Alert>
        <button className="btn primary block" onClick={() => nav('/app')}>Ir a mi agenda</button>
      </div>)
    )
  }

  if (!data) return shell(<Spinner rows={3} />)
  const first = (data.client?.full_name ?? data.profile.full_name).split(' ')[0]
  const tabs: [Tab, string][] = [['reservas', 'Mis reservas'], ['historial', 'Historial'], ...(data.card ? [['tarjeta', 'Mi tarjeta'] as [Tab, string]] : []), ['datos', 'Mis datos']]

  return (
    <div className="site">
      <SiteHeader />
      <main className="wrap page-pad stack">
      <header className="acct-head">
        <span className="coin-mono sm" aria-hidden style={{ width: 64, height: 64, fontSize: '1.6rem' }}>{initials(data.client?.full_name ?? data.profile.full_name)}</span>
        <div className="grow" style={{ minWidth: 180 }}>
          <h1>Hola, {first}</h1>
          <span className="who-mail">{data.profile.email}</span>
        </div>
        <dl className="acct-stats">
          <div><dt>Próximas</dt><dd>{data.upcoming.length}</dd></div>
          <div><dt>Visitas</dt><dd>{data.past.filter((r) => r.status === 'completed').length}</dd></div>
          {data.card && <div><dt>Sellos</dt><dd>{data.card.stamps}/{data.card.required}</dd></div>}
        </dl>
      </header>
      {error && <Alert tone="bad">{error}</Alert>}
      <div className="tabs" role="tablist" aria-label="Sección">
        {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="acct-body stack">

      {tab === 'reservas' && (
        <>
          {data.upcoming.length === 0 ? (
            <div className="panel"><Empty icon={<IconCalendar size={28} />} title="No tienes reservas próximas">Elige barbero y horario en un minuto.</Empty></div>
          ) : <Rows rows={data.upcoming} />}
          <div><Link className="btn gold lg" to="/reservar">Reservar un corte</Link></div>
          {push !== 'na' && (
            <div className={`panel stack remind-card ${push === 'on' ? 'on' : ''}`} style={{ maxWidth: 560 }}>
              <h3 className="row"><IconBell size={20} />{push === 'on' ? 'Recordatorios activados' : 'Recordatorios de tus citas'}</h3>
              {push === 'on'
                ? <p className="ink2 small">Te avisamos en este celular antes de cada una de tus citas.</p>
                : pushBlocked()
                  ? <p className="ink2 small">Las notificaciones están bloqueadas para esta página. Actívalas en los ajustes del navegador.</p>
                  : <>
                      <p className="ink2 small">Actívalo una vez y te avisamos antes de cada cita que reserves con tu cuenta.</p>
                      <button className="btn primary" style={{ alignSelf: 'flex-start' }} onClick={() => void activatePush()}><IconBell size={18} />Activar recordatorios</button>
                    </>}
              {pushMsg && <Alert tone="bad">{pushMsg}</Alert>}
            </div>
          )}
          <p className="muted small">¿Reservaste antes sin cuenta? Abre el enlace de esa reserva estando dentro de tu cuenta y toca “Guardar esta reserva en mi cuenta”.</p>
        </>
      )}

      {tab === 'historial' && (
        data.past.length === 0
          ? <div className="panel"><Empty icon={<IconCalendar size={28} />} title="Todavía no hay visitas anteriores" /></div>
          : <Rows rows={data.past} repeat />
      )}

      {tab === 'tarjeta' && data.card && (
        <section className="panel stack" style={{ alignItems: 'stretch', maxWidth: 560 }}>
          <div className="row between"><h2>Tarjeta de sellos</h2><span className="badge teal">{data.card.stamps}/{data.card.required}</span></div>
          <div className="stamps" aria-label={`${data.card.stamps} de ${data.card.required} sellos`}>
            {Array.from({ length: data.card.required }, (_, i) => (
              <span key={i} className={`stamp ${i < data.card!.stamps ? 'on' : ''} ${data.card!.mid_at === i + 1 ? 'mid' : ''}`}>{i + 1}</span>
            ))}
          </div>
          {data.card.ready
            ? <Alert tone="ok">¡Tarjeta llena! Muéstrala en el local y recibe: <b>{data.card.reward}</b></Alert>
            : <p className="ink2">Premio al llenarla: <b>{data.card.reward}</b>{data.card.mid_at && data.card.mid_reward ? `. Al sello ${data.card.mid_at}: ${data.card.mid_reward}` : ''}.</p>}
          <div style={{ alignSelf: 'center' }}><QR value={`${window.location.origin}/tarjeta/${data.card.token}`} label="Código de tu tarjeta" size={190} /></div>
          <p className="muted small center">Muestra este código al terminar tu corte para que te pongan el sello.</p>
        </section>
      )}

      {tab === 'datos' && <div style={{ maxWidth: 560 }}><ProfileForm onSaved={() => void load()} /></div>}
      </div>
      </main>
    </div>
  )
}
