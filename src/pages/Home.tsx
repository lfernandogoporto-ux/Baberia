import { useEffect, useState, type ComponentType } from 'react'
import { Link } from 'react-router-dom'
import { supabase, publicUrl } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import type { Barber } from '../lib/types'
import { WEEKDAYS, WEEK_ORDER, dateTimeLabel, hhmm, mins, money, todayStr } from '../lib/format'
import { initials } from '../components/ui'
import { BusinessJsonLd, SiteFooter, SiteHeader, usePageTitle } from '../components/site'
import {
  IconArrowRight, IconCalendar, IconChat, IconChevronRight, IconClock, IconGift, IconInstagram, IconPhone, IconPin,
  IconRazor, IconScissors, IconShield, IconSparkle, IconStar, IconWave,
} from '../components/icons'

interface ShopPublic {
  name: string; address: string | null; phone: string | null; whatsapp: string | null; instagram: string | null
  maps_url: string | null; about: string | null; hide_prices: boolean; queue_enabled: boolean
  loyalty: { stamps: number; reward: string } | null
  today_open: string | null; today_close: string | null; open_now: boolean
  week: { weekday: number; open: string; close: string }[]
  services: { name: string; price: number; minutes: number }[]
  reviews: { stars: number; comment: string; client: string; barber: string }[]
  rating: number | null; ratings_count: number
  photos: string[]
}
interface Next { id: string; starts_at: string; barber: string; services: string }

const digits = (p: string | null) => (p ?? '').replace(/\D/g, '')
const waNumber = (p: string | null) => { const d = digits(p); return d.length === 8 ? `591${d}` : d }

/** Ícono según el nombre del servicio */
const serviceIcon = (name: string): ComponentType<{ size?: number }> => {
  const n = name.toLowerCase()
  if (/barba|afeit/.test(n)) return IconRazor
  if (/ondul|rizo|perman|tinte|color/.test(n)) return IconWave
  if (/ceja|facial|limpieza|mascarilla/.test(n)) return IconSparkle
  return IconScissors
}

const STEPS: [string, string][] = [
  ['Elige a tu barbero', 'Mira su calificación y sus trabajos, o deja que te toque el primero libre.'],
  ['Elige tus servicios', 'Corte, barba, cejas o todo junto. Ves el precio y el tiempo antes de confirmar.'],
  ['Elige el horario', 'Solo ves horas realmente libres. Te guardamos el lugar mientras confirmas.'],
]

export default function Home() {
  const { settings, profile, session } = useAuth()
  const [shop, setShop] = useState<ShopPublic | null>(null)
  const [barbers, setBarbers] = useState<Barber[]>([])
  const [next, setNext] = useState<Next | null>(null)
  const [stamps, setStamps] = useState<{ stamps: number; required: number } | null>(null)
  const isClient = profile?.role === 'client'
  usePageTitle(null)

  useEffect(() => {
    void supabase.rpc('shop_public').then(({ data }) => data && setShop(data as ShopPublic))
    void supabase.rpc('list_barbers').then(({ data }) => setBarbers((data as Barber[]) ?? []))
  }, [])
  useEffect(() => {
    if (!session || !isClient) return
    void supabase.rpc('my_account').then(({ data }) => {
      const d = data as { upcoming: Next[]; card: { stamps: number; required: number } | null } | null
      setNext(d?.upcoming?.[0] ?? null)
      setStamps(d?.card ?? null)
    })
  }, [session, isClient])

  const name = shop?.name ?? settings?.name ?? 'Bunny Barber Studio'
  const hours = shop?.today_open ? `${hhmm(shop.today_open)} a ${hhmm(shop.today_close!)}` : null
  const services = shop?.services ?? []
  const fromPrice = services.length ? Math.min(...services.map((s) => Number(s.price))) : null
  const hasContact = !!(shop && (shop.whatsapp || shop.phone || shop.instagram))
  const statusText = !shop ? '' : shop.open_now ? `Abierto ahora · hoy de ${hours}` : hours ? `Hoy atendemos de ${hours}` : 'Reserva en línea las 24 horas'

  return (
    <div className="site">
      <SiteHeader overlay />
      <BusinessJsonLd shop={shop} />

      {/* ===== Portada ===== */}
      <section className="hero2">
        <div className="hero2-glow" aria-hidden />
        <div className="wrap hero2-grid">
          <div className="hero2-copy">
            {shop && (
              <p className={`open-chip ${shop.open_now ? 'on' : ''}`}>
                <span className="dot" aria-hidden />{statusText}
              </p>
            )}
            <h1 className="hero2-title">{name}</h1>
            <p className="hero2-lede">
              {shop?.about ?? 'Cortes clásicos y modernos, barba a navaja y atención sin apuro en Cochabamba. Reserva tu horario en un minuto, sin llamadas ni esperas.'}
            </p>
            <div className="hero2-actions">
              <Link className="btn gold lg" to="/reservar">Reservar mi corte<IconArrowRight size={20} /></Link>
              {shop?.queue_enabled && shop.open_now
                ? <Link className="btn outline-light lg" to="/fila">Ya estoy en el local</Link>
                : <a className="btn outline-light lg" href="#servicios">Ver servicios y precios</a>}
            </div>
            <dl className="hero2-stats">
              {fromPrice != null && !shop?.hide_prices && <div><dt>Servicios desde</dt><dd>{money(fromPrice)}</dd></div>}
              {barbers.length > 0 && <div><dt>{barbers.length === 1 ? 'Barbero' : 'Barberos'}</dt><dd>{barbers.length}</dd></div>}
              {shop?.rating && shop.ratings_count > 0
                ? <div><dt>{shop.ratings_count} opiniones</dt><dd className="row" style={{ gap: 6 }}><IconStar size={20} filled />{Number(shop.rating).toFixed(1)}</dd></div>
                : <div><dt>Reserva</dt><dd>En 1 min</dd></div>}
            </dl>
          </div>
          <div className="hero2-art" aria-hidden>
            <div className="coin-badge"><img src="/logo.webp" width={300} height={300} alt="" /></div>
          </div>
        </div>
      </section>
      <div className="pole thick" aria-hidden />

      {/* ===== Bienvenida del cliente con cuenta ===== */}
      {isClient && (
        <section className="wrap welcome">
          <div className="welcome-card">
            <div className="grow">
              <h2>Hola, {profile!.full_name.split(' ')[0]}</h2>
              {next
                ? <p className="ink2">Tu próxima cita: <b>{dateTimeLabel(next.starts_at)}</b> · {next.services} con {next.barber}</p>
                : <p className="ink2">No tienes citas próximas. ¿Agendamos la siguiente?</p>}
            </div>
            {stamps && (
              <Link to="/cuenta" className="welcome-stamps" aria-label={`Tarjeta de sellos: ${stamps.stamps} de ${stamps.required}`}>
                <span className="small muted">Tu tarjeta</span>
                <b className="num">{stamps.stamps}/{stamps.required}</b>
                <span className="hbar"><i style={{ transform: `scaleX(${stamps.stamps / stamps.required})` }} /></span>
              </Link>
            )}
            <Link className="btn primary" to={next ? `/reserva/${next.id}` : '/reservar'}>{next ? 'Ver mi cita' : 'Reservar'}<IconChevronRight size={18} /></Link>
          </div>
        </section>
      )}

      {/* ===== Servicios ===== */}
      <section id="servicios" className="sec">
        <div className="wrap">
          <div className="sec-head">
            <h2>Servicios</h2>
            <p className="ink2">Precios claros y tiempos reales. Puedes combinar varios en una misma cita.</p>
          </div>
          {!shop ? <div className="svc-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="svc-card ghosted" />)}</div> : (
            <div className="svc-grid">
              {services.map((s) => {
                const Icon = serviceIcon(s.name)
                return (
                  <Link key={s.name} to="/reservar" className="svc-card">
                    <span className="svc-icon"><Icon size={26} /></span>
                    <h3>{s.name}</h3>
                    <span className="svc-meta"><IconClock size={16} />Unos {mins(s.minutes)}</span>
                    <span className="svc-foot">
                      {!shop.hide_prices ? <b className="svc-price">{money(s.price)}</b> : <span className="muted small">Consulta el precio</span>}
                      <span className="svc-go">Reservar<IconArrowRight size={16} /></span>
                    </span>
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* ===== Cómo funciona ===== */}
      <section id="como-funciona" className="sec alt">
        <div className="wrap">
          <div className="sec-head">
            <h2>Tu reserva en tres pasos</h2>
            <p className="ink2">Sin crear cuenta, sin llamadas. Recibes un enlace para ver, pagar o cancelar tu cita cuando quieras.</p>
          </div>
          <ol className="how">
            {STEPS.map(([t, d], i) => (
              <li key={t}>
                <span className="how-n">{i + 1}</span>
                <h3>{t}</h3>
                <p className="ink2">{d}</p>
              </li>
            ))}
          </ol>
          <div className="perks">
            <div><IconCalendar size={22} /><span>Agrégalo a tu calendario y recibe un recordatorio en el celular</span></div>
            <div><IconShield size={22} /><span>Paga en el local o por adelantado con QR</span></div>
            <div><IconGift size={22} /><span>Cada visita suma un sello en tu tarjeta</span></div>
          </div>
        </div>
      </section>

      {/* ===== Barberos ===== */}
      {barbers.length > 0 && (
        <section id="barberos" className="sec">
          <div className="wrap">
            <div className="sec-head">
              <h2>Nuestro equipo</h2>
              <p className="ink2">Elige con quién te cortas y mira sus horarios libres.</p>
            </div>
            <div className="barber-grid">
              {barbers.map((b) => (
                <Link key={b.id} to={`/reservar?barbero=${b.id}`} className="barber-card">
                  <div className="barber-photo">
                    {b.photos?.[0]
                      ? <img src={publicUrl(b.photos[0]) ?? ''} alt="" loading="lazy" />
                      : <span className="coin-mono">{initials(b.full_name)}</span>}
                  </div>
                  <div className="barber-body">
                    <h3>{b.full_name}</h3>
                    <span className="sub row" style={{ gap: 4 }}>
                      {b.rating != null && Number(b.ratings_count) > 0
                        ? <><IconStar size={15} filled style={{ color: 'var(--copper)' }} />{Number(b.rating).toFixed(1)} · {b.ratings_count} {Number(b.ratings_count) === 1 ? 'opinión' : 'opiniones'}</>
                        : 'Barbero del estudio'}
                    </span>
                    <span className="barber-go">Reservar con {b.full_name.split(' ')[0]}<IconArrowRight size={16} /></span>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ===== Galería ===== */}
      {shop && shop.photos.length > 0 && (
        <section className="sec alt">
          <div className="wrap">
            <div className="sec-head"><h2>Trabajos recientes</h2><p className="ink2">Cortes hechos en el estudio.</p></div>
            <div className="gallery2">{shop.photos.map((p) => <img key={p} src={publicUrl(p) ?? ''} alt="Corte hecho en la barbería" loading="lazy" />)}</div>
          </div>
        </section>
      )}

      {/* ===== Opiniones ===== */}
      {shop && shop.reviews.length > 0 && (
        <section className="sec">
          <div className="wrap">
            <div className="sec-head">
              <h2>Lo que dicen nuestros clientes</h2>
              {shop.rating && <p className="ink2 row" style={{ gap: 6 }}><IconStar size={18} filled style={{ color: 'var(--copper)' }} /><b>{Number(shop.rating).toFixed(1)} de 5</b> en {shop.ratings_count} opiniones</p>}
            </div>
            <div className="review-grid">
              {shop.reviews.map((r, i) => (
                <figure key={i} className="review">
                  <span className="row" style={{ gap: 2, color: 'var(--copper)' }} aria-label={`${r.stars} estrellas`}>{Array.from({ length: r.stars }, (_, j) => <IconStar key={j} size={16} filled />)}</span>
                  <blockquote>“{r.comment}”</blockquote>
                  <figcaption className="muted small">{r.client} · con {r.barber}</figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* ===== Fidelidad ===== */}
      {shop?.loyalty && (
        <section className="sec">
          <div className="wrap">
            <div className="loyal">
              <div className="stack">
                <h2>Tarjeta de sellos</h2>
                <p className="loyal-lede">Junta {shop.loyalty.stamps} sellos y llévate <b>{shop.loyalty.reward.toLowerCase()}</b>. Un sello por cada visita, directo en tu celular.</p>
                <div><Link to="/cuenta" className="btn gold">{isClient ? 'Ver mi tarjeta' : 'Crear mi cuenta gratis'}</Link></div>
              </div>
              <div className="loyal-card" aria-hidden>
                <div className="row between"><span className="loyal-name">{name}</span><IconGift size={22} /></div>
                <div className="stamps mini">
                  {Array.from({ length: Math.min(shop.loyalty.stamps, 10) }, (_, i) => <span key={i} className={`stamp ${i < 6 ? 'on' : ''}`}>{i + 1}</span>)}
                </div>
                <span className="small" style={{ opacity: 0.7 }}>Premio: {shop.loyalty.reward}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ===== Ubicación y horario ===== */}
      <section id="ubicacion" className="sec alt">
        <div className="wrap">
          <div className="sec-head"><h2>Visítanos</h2><p className="ink2">Te esperamos en el estudio. Llega unos minutos antes de tu hora.</p></div>
          <div className="visit-grid">
            <div className="panel stack">
              <h3 className="row"><IconClock size={20} />Horario de atención</h3>
              {shop && shop.week.length > 0 ? (
                <table className="hours2"><tbody>
                  {WEEK_ORDER.map((d) => {
                    const w = shop.week.find((x) => x.weekday === d)
                    const today = new Date(`${todayStr()}T12:00:00Z`).getUTCDay() === d // día de hoy en Bolivia
                    return <tr key={d} className={today ? 'today' : ''}><th scope="row">{WEEKDAYS[d]}{today && <span className="badge teal" style={{ marginLeft: 8 }}>Hoy</span>}</th><td className="num">{w ? `${hhmm(w.open)} – ${hhmm(w.close)}` : 'Cerrado'}</td></tr>
                  })}
                </tbody></table>
              ) : <p className="ink2">Los horarios se muestran al reservar, según la agenda de cada barbero.</p>}
            </div>
            <div className="panel stack">
              <h3 className="row"><IconPin size={20} />Dónde estamos</h3>
              <p className="ink2">{shop?.address ?? 'Cochabamba, Bolivia'}</p>
              {shop?.maps_url && <div><a className="btn small" href={shop.maps_url} target="_blank" rel="noreferrer"><IconPin size={18} />Cómo llegar</a></div>}
              {hasContact && (
                <>
                  <h3 className="row" style={{ marginTop: 8 }}><IconChat size={20} />Contacto</h3>
                  <div className="row wrap">
                    {shop!.whatsapp && <a className="btn small" href={`https://wa.me/${waNumber(shop!.whatsapp)}`} target="_blank" rel="noreferrer"><IconChat size={18} />WhatsApp</a>}
                    {shop!.phone && <a className="btn small" href={`tel:+${waNumber(shop!.phone)}`}><IconPhone size={18} />Llamar</a>}
                    {shop!.instagram && <a className="btn small" href={`https://instagram.com/${shop!.instagram.replace(/^@/, '')}`} target="_blank" rel="noreferrer"><IconInstagram size={18} />Instagram</a>}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ===== Llamado final ===== */}
      <section className="cta-band">
        <div className="wrap cta-inner">
          <div>
            <h2>¿Listo para tu próximo corte?</h2>
            <p>Elige barbero, servicio y hora. Te toma menos de un minuto.</p>
          </div>
          <Link className="btn gold lg" to="/reservar">Reservar ahora<IconArrowRight size={20} /></Link>
        </div>
      </section>

      <SiteFooter />
    </div>
  )
}
