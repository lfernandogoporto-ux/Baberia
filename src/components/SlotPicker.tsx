import { useEffect, useMemo, useRef, useState } from 'react'
import { addDays, dayLabel, time, todayStr } from '../lib/format'
import { Spinner } from './ui'

/** Días como fichas y los horarios libres de ese día */
/** `reloadKey`: cuando cambia (por ejemplo, otro barbero o servicios), se vuelven a pedir los horarios */
export function SlotPicker({ load, value, onPick, maxDays, reloadKey = '' }: { load: (date: string) => Promise<string[]>; value: string | null; onPick: (iso: string) => void; maxDays: number; reloadKey?: string }) {
  const loadRef = useRef(load)
  loadRef.current = load
  const [date, setDate] = useState(todayStr())
  const [slots, setSlots] = useState<string[] | null>(null)
  const days = useMemo(() => Array.from({ length: maxDays + 1 }, (_, i) => addDays(todayStr(), i)), [maxDays])
  useEffect(() => {
    let alive = true
    setSlots(null)
    void loadRef.current(date).then((s) => { if (alive) setSlots(s) })
    return () => { alive = false }
  }, [date, reloadKey])
  return (
    <div className="stack tight">
      <div className="days" role="tablist" aria-label="Día">
        {days.map((d) => (
          <button key={d} type="button" role="tab" aria-selected={d === date} className="day" onClick={() => setDate(d)}>
            <span className="dw">{d === todayStr() ? 'Hoy' : dayLabel(d, { weekday: 'short' }).replace('.', '')}</span>
            <span className="dn">{Number(d.slice(8))}</span>
          </button>
        ))}
      </div>
      {slots === null ? <Spinner rows={1} /> : slots.length === 0 ? (
        <p className="muted small">Sin horarios libres ese día. Prueba otro día.</p>
      ) : (
        <div className="slots">
          {slots.map((s) => (
            <button key={s} type="button" className="slot" aria-pressed={value === s} style={value === s ? { borderColor: 'var(--teal)', background: 'var(--teal-bg)' } : undefined} onClick={() => onPick(s)}>{time(s)}</button>
          ))}
        </div>
      )}
    </div>
  )
}

