import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { IconChevronLeft, IconMenu, IconUser, IconX } from './icons'

const SECTIONS: [string, string][] = [
  ['#servicios', 'Servicios'],
  ['#barberos', 'Barberos'],
  ['#como-funciona', 'Cómo funciona'],
  ['#ubicacion', 'Ubicación'],
]

/** Barra superior del sitio público: logo, secciones, cuenta y botón de reservar */
export function SiteHeader({ overlay = false, back }: { overlay?: boolean; back?: { to?: string; onClick?: () => void; label: string } }) {
  const { settings, profile, isStaff, isAdmin, loading } = useAuth()
  const [scrolled, setScrolled] = useState(!overlay)
  const [open, setOpen] = useState(false)
  const name = settings?.name ?? 'Bunny Barber Studio'

  useEffect(() => {
    if (!overlay) return
    const h = () => setScrolled(window.scrollY > 24)
    h()
    window.addEventListener('scroll', h, { passive: true })
    return () => window.removeEventListener('scroll', h)
  }, [overlay])

  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open])

  const account = isStaff
    ? (isAdmin ? { to: '/app/panel', label: 'Mi panel' } : { to: '/app', label: 'Mi agenda' })
    : profile?.role === 'client'
      ? { to: '/cuenta', label: 'Mi cuenta' }
      : { to: '/cuenta', label: 'Entrar' }

  return (
    <header className={`site-head ${overlay ? 'overlay' : ''} ${scrolled || open ? 'solid' : ''}`}>
      <div className="wrap site-head-inner">
        {back && (back.to
          ? <Link to={back.to} className="btn icon ghost on-dark" aria-label={back.label}><IconChevronLeft /></Link>
          : <button className="btn icon ghost on-dark" onClick={back.onClick} aria-label={back.label}><IconChevronLeft /></button>)}
        <Link to="/" className="site-brand" aria-label={`${name}, ir al inicio`}>
          <img src="/logo-256.webp" width={40} height={40} alt="" />
          <span>{name}</span>
        </Link>
        {overlay && (
          <nav className="site-links" aria-label="Secciones">
            {SECTIONS.map(([href, label]) => <a key={href} href={href}>{label}</a>)}
          </nav>
        )}
        <div className="site-actions">
          {!loading && (
            <NavLink to={account.to} className="btn small ghost on-dark site-account">
              <IconUser size={19} /><span>{account.label}</span>
            </NavLink>
          )}
          <Link to="/reservar" className="btn small gold">Reservar</Link>
          {overlay && (
            <button className="btn icon ghost on-dark site-burger" aria-expanded={open} aria-label={open ? 'Cerrar menú' : 'Abrir menú'} onClick={() => setOpen(!open)}>
              {open ? <IconX /> : <IconMenu />}
            </button>
          )}
        </div>
      </div>
      {overlay && open && (
        <nav className="site-drawer" aria-label="Secciones">
          {SECTIONS.map(([href, label]) => <a key={href} href={href} onClick={() => setOpen(false)}>{label}</a>)}
          <Link to={account.to} onClick={() => setOpen(false)}>{account.label}</Link>
        </nav>
      )}
    </header>
  )
}

/** Pie del sitio público */
export function SiteFooter({ extra }: { extra?: ReactNode }) {
  const { settings, isStaff } = useAuth()
  const name = settings?.name ?? 'Bunny Barber Studio'
  return (
    <footer className="site-foot">
      <div className="pole" aria-hidden />
      <div className="wrap site-foot-grid">
        <div className="stack tight">
          <Link to="/" className="site-brand"><img src="/logo-256.webp" width={44} height={44} alt="" /><span>{name}</span></Link>
          <p className="foot-muted">Barbería en Cochabamba. Cortes, barba y cuidado con reserva en línea.</p>
          {extra}
        </div>
        <nav className="stack tight" aria-label="Clientes">
          <b>Clientes</b>
          <Link to="/reservar">Reservar un corte</Link>
          <Link to="/cuenta">Mi cuenta y mis reservas</Link>
          <Link to="/fila">Fila del local</Link>
        </nav>
        <nav className="stack tight" aria-label="Equipo">
          <b>Equipo</b>
          {isStaff ? <Link to="/app">Abrir mi agenda</Link> : <Link to="/login">Entrar al equipo</Link>}
          <Link to="/pantalla">Pantalla del local</Link>
        </nav>
      </div>
      <div className="wrap foot-legal">© {new Date().getFullYear()} {name}. Todos los derechos reservados.</div>
    </footer>
  )
}

/** Pantalla de entrar o crear cuenta: panel de marca a la izquierda y formulario a la derecha */
export function AuthShell({ title, lead, points, children }: { title: string; lead: string; points: string[]; children: ReactNode }) {
  const { settings } = useAuth()
  return (
    <div className="auth-shell">
      <aside className="auth-brand">
        <Link to="/" className="site-brand"><img src="/logo-256.webp" width={44} height={44} alt="" /><span>{settings?.name ?? 'Bunny Barber Studio'}</span></Link>
        <div className="auth-brand-body">
          <div className="coin-badge small" aria-hidden><img src="/logo.webp" alt="" width={140} height={140} /></div>
          <ul className="auth-points">
            {points.map((p) => <li key={p}>{p}</li>)}
          </ul>
        </div>
        <div className="pole" aria-hidden />
      </aside>
      <main className="auth-main">
        <div className="auth-card stack">
          <Link to="/" className="btn small ghost auth-back"><IconChevronLeft size={18} />Volver al inicio</Link>
          <img className="auth-mlogo" src="/logo-256.webp" width={72} height={72} alt="" />
          <div className="stack tight">
            <h1>{title}</h1>
            <p className="ink2">{lead}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  )
}

/** Título de la pestaña del navegador (y de Google) para cada página */
export function usePageTitle(title: string | null | undefined) {
  const { settings } = useAuth()
  const shop = settings?.name ?? 'Bunny Barber Studio'
  useEffect(() => {
    document.title = title ? `${title} · ${shop}` : `${shop} · Barbería en Cochabamba`
  }, [title, shop])
}

/** Datos del negocio en el formato que entiende Google (aparece mejor en búsquedas y en Maps) */
export function BusinessJsonLd({ shop }: {
  shop: { name: string; address: string | null; phone: string | null; whatsapp: string | null; instagram: string | null; maps_url: string | null; about: string | null
    week: { weekday: number; open: string; close: string }[]; services: { name: string; price: number }[]; rating: number | null; ratings_count: number } | null
}) {
  useEffect(() => {
    if (!shop) return
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    const origin = window.location.origin
    const phone = (shop.phone ?? shop.whatsapp ?? '').replace(/\D/g, '')
    const prices = shop.services.map((s) => Number(s.price)).filter((p) => p > 0)
    const data: Record<string, unknown> = {
      '@context': 'https://schema.org', '@type': 'HairSalon', name: shop.name, url: `${origin}/`, image: `${origin}/og-image.jpg`, logo: `${origin}/logo.webp`,
      description: shop.about ?? 'Barbería en Cochabamba con reserva en línea.',
      ...(shop.address ? { address: { '@type': 'PostalAddress', streetAddress: shop.address, addressLocality: 'Cochabamba', addressCountry: 'BO' } } : {}),
      ...(phone ? { telephone: `+${phone.length === 8 ? `591${phone}` : phone}` } : {}),
      ...(prices.length ? { priceRange: `Bs ${Math.min(...prices)} - Bs ${Math.max(...prices)}`, currenciesAccepted: 'BOB' } : {}),
      ...(shop.week.length ? { openingHoursSpecification: shop.week.map((w) => ({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAYS[w.weekday], opens: w.open.slice(0, 5), closes: w.close.slice(0, 5) })) } : {}),
      ...(shop.rating && shop.ratings_count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(shop.rating).toFixed(1), reviewCount: shop.ratings_count } } : {}),
      sameAs: [shop.instagram ? `https://instagram.com/${shop.instagram.replace(/^@/, '')}` : null, shop.maps_url].filter(Boolean),
      potentialAction: { '@type': 'ReserveAction', target: `${origin}/reservar` },
    }
    const el = document.createElement('script')
    el.type = 'application/ld+json' // solo datos: el navegador no lo ejecuta
    el.textContent = JSON.stringify(data)
    document.head.appendChild(el)
    return () => { el.remove() }
  }, [shop])
  return null
}
