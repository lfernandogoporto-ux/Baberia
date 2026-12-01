// Enlaces de WhatsApp con mensaje listo y descargas para Excel (CSV)

/** Abre WhatsApp con el mensaje escrito; el número va con código de país (591…) */
export const waLink = (phone: string | null | undefined, text: string) => {
  const d = (phone ?? '').replace(/\D/g, '')
  const n = d.length === 8 ? `591${d}` : d
  return `https://wa.me/${n}?text=${encodeURIComponent(text)}`
}

/** Descarga una tabla como CSV que Excel abre bien (con ; y acentos) */
export function downloadCsv(filename: string, head: string[], rows: (string | number | null | undefined)[][]) {
  const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const csv = [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
