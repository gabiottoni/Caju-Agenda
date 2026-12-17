import { QrBlock } from './Qr.jsx'
import { PhotoEditor, deletePhotos, CoverEditor } from './Photos.jsx'
import { useEffect, useRef, useState } from 'react'
import { PushCard } from './Push.jsx'
import { sb, curSymbol, CURRENCIES, waLink, errMsg, fDur, fMoney, WEEKDAYS, isoDate, addDays, fDay, fTime, SUPABASE_URL } from './lib.js'

const EMPTY = { name: '', description: '', duration: '30', price: '', compare: '', photos: [], returnKind: 'none', returnWeeks: '', maintenanceId: '' }
export const RETURN_KINDS = { none: 'Nenhum', maintenance: 'Manutenção', return: 'Retorno sugerido' }
const cents = (v) => (v === '' ? null : Math.round(Number(v.replace(',', '.')) * 100))

export function Services({ salon, services, reload }) {
  const [f, setF] = useState(EMPTY)
  const [editId, setEditId] = useState(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const formRef = useRef(null)
  // leva o ecrã até ao formulário quando abre (no telemóvel a lista é comprida)
  useEffect(() => { if (open) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [open, editId])

  function edit(s) {
    setEditId(s.id); setOpen(true)
    setF({ name: s.name, description: s.description ?? '', duration: String(s.duration_min), price: s.price_cents == null ? '' : String(s.price_cents / 100), compare: s.compare_cents == null ? '' : String(s.compare_cents / 100), photos: s.photos ?? [], returnKind: s.return_kind ?? 'none', returnWeeks: s.return_weeks == null ? '' : String(s.return_weeks), maintenanceId: s.maintenance_service_id ?? '' })
  }
  async function save(e) {
    e.preventDefault(); setError('')
    const row = {
      salon_id: salon.id,
      name: f.name.trim(),
      description: f.description.trim() || null,
      duration_min: Number(f.duration),
      price_cents: cents(f.price),
      compare_cents: cents(f.compare),
      photos: f.photos,
      return_kind: f.returnKind,
      return_weeks: f.returnKind === 'none' ? null : Number(f.returnWeeks),
      maintenance_service_id: f.returnKind === 'maintenance' && f.maintenanceId ? f.maintenanceId : null,
    }
    if (f.returnKind !== 'none') {
      const w = String(f.returnWeeks).trim()
      if (!w) return setError('Indique o intervalo em semanas.')
      if (!/^\d+$/.test(w)) return setError('Use um número inteiro de semanas.')
      if (Number(w) < 1 || Number(w) > 52) return setError('O intervalo tem de ser entre 1 e 52 semanas.')
    }
    if (row.compare_cents != null && (row.price_cents == null || row.compare_cents <= row.price_cents)) return setError('O “preço antes” tem de ser maior do que o preço.')
    const before = editId ? services.find((x) => x.id === editId)?.photos ?? [] : []
    const { error } = editId ? await sb.from('services').update(row).eq('id', editId) : await sb.from('services').insert({ ...row, sort: services.length })
    if (error) return setError(errMsg(error))
    deletePhotos(before.filter((u) => !f.photos.includes(u)))
    setF(EMPTY); setEditId(null); setOpen(false); reload()
  }
  async function toggle(s) { await sb.from('services').update({ active: !s.active }).eq('id', s.id); reload() }
  async function move(s, dir) {
    const list = [...services]
    const i = list.findIndex((x) => x.id === s.id)
    const j = i + dir
    if (j < 0 || j >= list.length) return
    ;[list[i], list[j]] = [list[j], list[i]]
    await Promise.all(list.map((x, k) => (x.sort !== k ? sb.from('services').update({ sort: k }).eq('id', x.id) : null)))
    reload()
  }
  async function del(s) {
    if (!confirm(`Apagar "${s.name}"? As marcações antigas mantêm-se.`)) return
    const { error } = await sb.from('services').delete().eq('id', s.id)
    if (error) { await sb.from('services').update({ active: false }).eq('id', s.id); alert('Este serviço tem marcações ligadas, por isso foi apenas ocultado.') }
    reload()
  }

  const form = (
        <form className="card stack" onSubmit={save} ref={formRef}>
          <h3>{editId ? 'Editar serviço' : 'Novo serviço'}</h3>
          {error && <p className="alert">{error}</p>}
          <label>Nome<input required maxLength={80} placeholder="Sobrancelha à linha" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label>Descrição <span className="muted">(opcional)</span><input maxLength={160} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <div className="two">
            <label>Duração (min)<input required type="number" min={5} max={600} step={5} value={f.duration} onChange={(e) => setF({ ...f, duration: e.target.value })} /></label>
            <label>Preço ({curSymbol()})<input inputMode="decimal" placeholder="25" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label>
          </div>
          <label>
            Preço antes ({curSymbol()}) <span className="muted">(opcional — para promoções)</span>
            <input inputMode="decimal" placeholder="Ex.: 65" value={f.compare} onChange={(e) => setF({ ...f, compare: e.target.value })} />
            <span className="muted small">Aparece riscado ao lado do preço: <s>{fMoney(6500)}</s> {fMoney(5500)}</span>
          </label>
          <fieldset className="stack tight">
            <label>
              Retorno ou manutenção
              <select value={f.returnKind} onChange={(e) => setF({ ...f, returnKind: e.target.value })}>
                <option value="none">Nenhum</option>
                <option value="maintenance">Manutenção (ex.: madeixas, luzes, extensão de pestanas ou unhas)</option>
                <option value="return">Retorno sugerido (ex.: lash lifting, brow lamination)</option>
              </select>
            </label>
            {f.returnKind !== 'none' && (
              <>
                <label>
                  {f.returnKind === 'maintenance' ? 'Manutenção a cada (semanas)' : 'Retorno sugerido após (semanas)'}
                  <input inputMode="numeric" placeholder={f.returnKind === 'maintenance' ? '3' : '6'} value={f.returnWeeks} onChange={(e) => setF({ ...f, returnWeeks: e.target.value })} />
                  {f.returnKind === 'return' && <span className="muted small">Tempo mínimo para não prejudicar os fios. A cliente entra em “Clientes a contactar” uns dias antes.</span>}
                </label>
                {f.returnKind === 'maintenance' && (
                  <label>
                    Serviço de manutenção a marcar <span className="muted">(opcional)</span>
                    <select value={f.maintenanceId} onChange={(e) => setF({ ...f, maintenanceId: e.target.value })}>
                      <option value="">O próprio serviço</option>
                      {services.filter((x) => x.id !== editId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                  </label>
                )}
              </>
            )}
          </fieldset>
          <PhotoEditor salonId={salon.id} value={f.photos} onChange={(photos) => setF({ ...f, photos })} />
          <div className="row-actions">
            <button className="btn primary">Guardar</button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>Cancelar</button>
          </div>
        </form>
  )

  return (
    <div className="stack">
      {services.length === 0 && <p className="empty">Adicione o primeiro serviço para as clientes poderem marcar.</p>}
      {services.map((s, i) => (
        <div key={s.id} className="stack tight">
        <div className={`card service-admin ${s.active ? '' : 'inactive'}`}>
          {s.photos?.[0] && <img className="svc-thumb" src={s.photos[0]} alt="" />}
          <div className="grow">
            <strong>{s.name}</strong>
            <span className="muted small block">{fDur(s.duration_min)} · {s.compare_cents ? <><s>{fMoney(s.compare_cents)}</s> </> : null}{fMoney(s.price_cents) || 'sem preço'}{s.return_kind && s.return_kind !== 'none' && ` · ${s.return_kind === 'maintenance' ? 'manutenção' : 'retorno'} ${s.return_weeks} sem.`}{!s.active && ' · oculto'}</span>
          </div>
          <div className="row-actions">
            <button className="btn small ghost" aria-label="Subir" disabled={i === 0} onClick={() => move(s, -1)}>↑</button>
            <button className="btn small ghost" aria-label="Descer" disabled={i === services.length - 1} onClick={() => move(s, 1)}>↓</button>
            <button className="btn small ghost" onClick={() => edit(s)}>Editar</button>
            <button className="btn small ghost" onClick={() => toggle(s)}>{s.active ? 'Ocultar' : 'Mostrar'}</button>
            <button className="btn small ghost danger" onClick={() => del(s)}>Apagar</button>
          </div>
        </div>
        {open && editId === s.id && form}
        </div>
      ))}
      {open && !editId ? form : !open && (
        <button className="btn primary" onClick={() => { setOpen(true); setEditId(null); setF(EMPTY) }}>+ Novo serviço</button>
      )}
    </div>
  )
}

const ORDER = [1, 2, 3, 4, 5, 6, 0]

export function Hours({ salon, hours, reload }) {
  const [adding, setAdding] = useState(null)
  const [a, setA] = useState('09:00')
  const [z, setZ] = useState('13:00')
  const [error, setError] = useState('')

  async function add(day) {
    setError('')
    if (z <= a) return setError('A hora de fim tem de ser depois do início.')
    const { error } = await sb.from('working_hours').insert({ salon_id: salon.id, weekday: day, start_time: a, end_time: z })
    if (error) return setError(errMsg(error))
    setAdding(null); reload()
  }
  async function remove(id) { await sb.from('working_hours').delete().eq('id', id); reload() }
  async function copyWeek(day) {
    const src = hours.filter((h) => h.weekday === day)
    if (!confirm('Copiar este horário para segunda a sábado (substitui os outros dias)?')) return
    const others = [1, 2, 3, 4, 5, 6].filter((d) => d !== day)
    await sb.from('working_hours').delete().eq('salon_id', salon.id).in('weekday', others)
    await sb.from('working_hours').insert(others.flatMap((d) => src.map((h) => ({ salon_id: salon.id, weekday: d, start_time: h.start_time, end_time: h.end_time }))))
    reload()
  }

  return (
    <div className="stack">
      <p className="muted small">Pode ter mais de um intervalo por dia (ex.: 9h–13h e 14h–19h para a pausa de almoço).</p>
      {error && <p className="alert">{error}</p>}
      {ORDER.map((d) => {
        const list = hours.filter((h) => h.weekday === d)
        return (
          <div key={d} className="card hours-day">
            <div className="hours-head">
              <strong>{WEEKDAYS[d]}</strong>
              {list.length === 0 && <span className="muted small">Fechado</span>}
            </div>
            <div className="chips">
              {list.map((h) => (
                <span key={h.id} className="chip">
                  {h.start_time.slice(0, 5)}–{h.end_time.slice(0, 5)}
                  <button aria-label="Remover intervalo" onClick={() => remove(h.id)}>×</button>
                </span>
              ))}
            </div>
            {adding === d ? (
              <div className="inline-form">
                <input type="time" value={a} onChange={(e) => setA(e.target.value)} aria-label="Início" />
                <span>–</span>
                <input type="time" value={z} onChange={(e) => setZ(e.target.value)} aria-label="Fim" />
                <button className="btn small primary" onClick={() => add(d)}>OK</button>
                <button className="btn small ghost" onClick={() => setAdding(null)}>×</button>
              </div>
            ) : (
              <div className="row-actions">
                <button className="link" onClick={() => setAdding(d)}>+ intervalo</button>
                {list.length > 0 && <button className="link" onClick={() => copyWeek(d)}>copiar para a semana</button>}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function Blocks({ salon, blocks, reload }) {
  const today = isoDate(new Date())
  const EMPTY_B = { from: today, to: today, allDay: true, start: '13:00', end: '14:00', reason: '', repeat: 'none', until: '' }
  const [f, setF] = useState(EMPTY_B)
  const [editId, setEditId] = useState(null)
  const [error, setError] = useState('')

  const isWhole = (s, t) => s.getHours() === 0 && s.getMinutes() === 0 && t.getHours() === 0 && t.getMinutes() === 0
  const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`

  function edit(b) {
    const s = new Date(b.starts_at)
    const t = new Date(b.ends_at)
    const whole = isWhole(s, t)
    setEditId(b.id); setError('')
    setF({ from: isoDate(s), to: isoDate(whole ? addDays(t, -1) : s), allDay: whole, start: whole ? '13:00' : hhmm(s), end: whole ? '14:00' : hhmm(t), reason: b.reason ?? '', repeat: 'none', until: '' })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  // Replicar: abre o formulário como novo bloqueio, igual a este, a repetir todas as semanas a partir da semana seguinte
  function replicate(b) {
    const s = new Date(b.starts_at)
    const t = new Date(b.ends_at)
    const whole = isWhole(s, t)
    const next = addDays(s, 7)
    const nextEnd = whole ? addDays(t, 6) : next
    setEditId(null); setError('')
    setF({ from: isoDate(next), to: isoDate(whole ? nextEnd : next), allDay: whole, start: whole ? '13:00' : hhmm(s), end: whole ? '14:00' : hhmm(t), reason: b.reason ?? '', repeat: 'weekly', until: isoDate(addDays(s, 7 * 8)) })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  function cancelEdit() { setEditId(null); setF(EMPTY_B); setError('') }

  async function save(e) {
    e.preventDefault(); setError('')
    const [y, m, d] = f.from.split('-').map(Number)
    const [y2, m2, d2] = (f.allDay ? f.to : f.from).split('-').map(Number)
    let s, t
    if (f.allDay) { s = new Date(y, m - 1, d); t = addDays(new Date(y2, m2 - 1, d2), 1) } else {
      const [h1, n1] = f.start.split(':').map(Number)
      const [h2, n2] = f.end.split(':').map(Number)
      s = new Date(y, m - 1, d, h1, n1); t = new Date(y, m - 1, d, h2, n2)
    }
    if (t <= s) return setError('O fim tem de ser depois do início.')
    const row = { starts_at: s.toISOString(), ends_at: t.toISOString(), reason: f.reason || null }
    let rows = [{ ...row, salon_id: salon.id }]
    if (!editId && f.repeat !== 'none') {
      if (!f.until) return setError('Escolha até quando repetir.')
      const step = { daily: 1, weekly: 7, biweekly: 14 }[f.repeat]
      const [yu, mu, du] = f.until.split('-').map(Number)
      const last = new Date(yu, mu - 1, du, 23, 59)
      if (last < s) return setError('A data "Repetir até" tem de ser depois do primeiro bloqueio.')
      // mantém a hora (addDays devolve meia-noite)
      const shift = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes())
      rows = []
      for (let k = 0; shift(s, k * step) <= last; k++) {
        if (rows.length >= 120) return setError('São mais de 120 bloqueios. Escolha uma data "até" mais próxima.')
        rows.push({ starts_at: shift(s, k * step).toISOString(), ends_at: shift(t, k * step).toISOString(), reason: f.reason || null, salon_id: salon.id })
      }
    }
    const { error } = editId
      ? await sb.from('blocks').update(row).eq('id', editId)
      : await sb.from('blocks').insert(rows)
    if (error) return setError(errMsg(error))
    setEditId(null); setF({ ...EMPTY_B, from: f.from, to: f.from }); reload()
  }
  async function remove(id) {
    if (!confirm('Remover este bloqueio?')) return
    await sb.from('blocks').delete().eq('id', id)
    if (id === editId) cancelEdit()
    reload()
  }
  const future = blocks.filter((b) => new Date(b.ends_at) > new Date())

  return (
    <div className="stack">
      <form className={`card stack ${editId ? 'editing' : ''}`} onSubmit={save}>
        <h3>{editId ? 'Editar bloqueio' : 'Bloquear horário'}</h3>
        {!editId && <p className="muted small">Folgas, férias, dias no outro salão… As clientes deixam de ver estes horários.</p>}
        {error && <p className="alert">{error}</p>}
        <label className="check"><input type="checkbox" checked={f.allDay} onChange={(e) => setF({ ...f, allDay: e.target.checked })} /> Dia(s) inteiro(s)</label>
        {f.allDay ? (
          <div className="two">
            <label>De<input type="date" required min={editId ? undefined : today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value, to: e.target.value > f.to ? e.target.value : f.to })} /></label>
            <label>Até<input type="date" required min={f.from} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          </div>
        ) : (
          <>
            <label>Dia<input type="date" required min={editId ? undefined : today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
            <div className="two">
              <label>Das<input type="time" required value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></label>
              <label>Às<input type="time" required value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></label>
            </div>
          </>
        )}
        {!editId && (
          <div className="two">
            <label>
              Repetir
              <select value={f.repeat} onChange={(e) => setF({ ...f, repeat: e.target.value, until: f.until || isoDate(addDays(new Date(f.from), e.target.value === 'daily' ? 6 : 7 * 8)) })}>
                <option value="none">Não repetir</option>
                <option value="daily">Todos os dias</option>
                <option value="weekly">Todas as semanas</option>
                <option value="biweekly">A cada 2 semanas</option>
              </select>
            </label>
            {f.repeat !== 'none' && <label>Até<input type="date" required min={f.from} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></label>}
          </div>
        )}
        <label>Motivo <span className="muted">(só você vê)</span><input maxLength={80} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Ex.: SGART" /></label>
        <div className="row-actions">
          <button className="btn primary">{editId ? 'Guardar alterações' : 'Bloquear'}</button>
          {editId && <button type="button" className="btn ghost" onClick={cancelEdit}>Cancelar</button>}
        </div>
      </form>
      {future.length === 0 ? (
        <p className="empty">Nenhum bloqueio futuro.</p>
      ) : (
        future.map((b) => {
          const s = new Date(b.starts_at)
          const t = new Date(b.ends_at)
          const whole = isWhole(s, t)
          const label = whole ? (t - s <= 864e5 ? fDay(s) : `${fDay(s)} → ${fDay(addDays(t, -1))}`) : `${fDay(s)}, ${fTime(s)}–${fTime(t)}`
          return (
            <div key={b.id} className={`card service-admin ${b.id === editId ? 'editing' : ''}`}>
              <div><strong>{label}</strong>{b.reason && <span className="muted small block">{b.reason}</span>}</div>
              <div className="row-actions">
                <button className="btn small ghost" onClick={() => edit(b)}>Editar</button>
                <button className="btn small ghost" onClick={() => replicate(b)}>Replicar</button>
                <button className="btn small ghost danger" onClick={() => remove(b.id)}>Remover</button>
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}

function CopyField({ label, value }) {
  const [ok, setOk] = useState(false)
  return (
    <div className="copy-field">
      <span className="small muted">{label}</span>
      <div>
        <input readOnly value={value} onFocus={(e) => e.target.select()} />
        <button type="button" className="btn small" onClick={async () => { try { await navigator.clipboard.writeText(value); setOk(true); setTimeout(() => setOk(false), 1500) } catch {} }}>
          {ok ? 'Copiado!' : 'Copiar'}
        </button>
      </div>
    </div>
  )
}

export function Settings({ salon, reload }) {
  const [f, setF] = useState({
    name: salon.name, phone: salon.phone ?? '', address: salon.address ?? '', notify_email: salon.notify_email ?? '',
    wa_reminders_enabled: salon.wa_reminders_enabled, wa_reminder_hours: salon.wa_reminder_hours, reminder_channel: salon.reminder_channel ?? 'whatsapp',
    maps_url: salon.maps_url ?? '', sell_products: salon.sell_products ?? false, push_upcoming: salon.push_upcoming, push_upcoming_min: salon.push_upcoming_min,
    min_notice_hours: salon.min_notice_hours, max_days_ahead: salon.max_days_ahead, cancel_limit_hours: salon.cancel_limit_hours, slot_step_min: salon.slot_step_min,
    currency: salon.currency ?? 'EUR', return_mode: salon.return_mode ?? 'manual', return_notice_days: salon.return_notice_days ?? 5,
    google_tag_id: salon.google_tag_id ?? '', google_ads_conversion: salon.google_ads_conversion ?? '', umami_website_id: salon.umami_website_id ?? '',
  })
  const [ok, setOk] = useState('')
  const [error, setError] = useState('')
  const link = `${location.href.split('#')[0]}#/s/${salon.slug}`
  const feed = `${SUPABASE_URL}/functions/v1/calendar-feed?token=${salon.calendar_token}`
  const webcal = feed.replace(/^https?:/, 'webcal:')

  async function save(e) {
    e.preventDefault(); setOk(''); setError('')
    const { error } = await sb.from('salons').update({ ...f, phone: f.phone || null, address: f.address || null, notify_email: f.notify_email || null, maps_url: f.maps_url.trim() || null, google_tag_id: f.google_tag_id.trim() || null, google_ads_conversion: f.google_ads_conversion.trim() || null, umami_website_id: f.umami_website_id.trim() || null }).eq('id', salon.id)
    if (error) return setError(errMsg(error))
    setOk('Guardado ✓'); reload()
  }
  async function newToken() {
    if (!confirm('Gerar um novo link? O antigo deixa de funcionar e terá de voltar a assinar no calendário.')) return
    await sb.from('salons').update({ calendar_token: crypto.randomUUID() }).eq('id', salon.id); reload()
  }
  const num = (k) => (e) => setF({ ...f, [k]: Number(e.target.value) })

  return (
    <div className="stack">
      <PushCard salon={salon} />
      <WhatsAppCard salon={salon} reload={reload} />
      <form className="card stack" onSubmit={save}>
        <h3>🔁 Mensagens de retorno</h3>
        <p className="muted small">A aba <b>Mensagens → Retornos</b> mostra as clientes que devem voltar e ainda não têm marcação, com a mensagem pronta (nome e procedimento). Defina o intervalo de cada serviço em <b>Serviços</b>.</p>
        <label>
          Modo
          <select value={f.return_mode} onChange={(e) => setF({ ...f, return_mode: e.target.value })}>
            <option value="manual">Manual — eu envio pelo meu WhatsApp</option>
            <option value="auto" disabled={!salon.wa_phone_number_id}>Automático — o app envia sozinho{salon.wa_phone_number_id ? '' : ' (ligue primeiro o WhatsApp)'}</option>
          </select>
          <span className="muted small">{f.return_mode === 'auto' ? 'Envia só às clientes que aceitaram mensagens de marketing, uma vez por retorno, entre as 10h e as 20h.' : 'Mostra todas as clientes; as que não aceitaram marketing aparecem com uma etiqueta e a decisão de enviar é sua.'}</span>
        </label>
        <label>
          Avisar
          <select value={f.return_notice_days} onChange={num('return_notice_days')}>
            {[0, 3, 5, 7, 10, 14].map((d) => <option key={d} value={d}>{d === 0 ? 'no dia do retorno ideal' : `${d} dias antes do retorno ideal`}</option>)}
          </select>
        </label>
        {f.return_mode === 'auto' && <ReturnTemplateStatus salon={salon} reload={reload} />}
        <button className="btn primary">Guardar</button>
      </form>
      <form className="card stack" onSubmit={save}>
        <h3>⏰ Aviso da próxima cliente</h3>
        <p className="muted small">Recebe uma notificação antes de uma cliente, <b>só quando há um intervalo antes dela</b> (sem outra cliente a terminar nesse período). Em dias de clientes seguidas não incomoda. Precisa das notificações ativas neste aparelho.</p>
        <label className="check"><input type="checkbox" checked={f.push_upcoming} onChange={(e) => setF({ ...f, push_upcoming: e.target.checked })} /> Avisar antes da próxima cliente</label>
        <label>
          Avisar
          <select value={f.push_upcoming_min} onChange={num('push_upcoming_min')}>
            {[30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`.replace('.5', ',5')} antes</option>)}
          </select>
        </label>
        <button className="btn primary">Guardar</button>
      </form>
      <CoverEditor salon={salon} reload={reload} />
      <section className="card stack">
        <h3>Link para as clientes</h3>
        <p className="muted small">Ponha na bio do Instagram, no WhatsApp Business e no Google.</p>
        <CopyField label="Link de marcação" value={link} />
        <div className="row-actions">
          <a className="btn small" href={`#/s/${salon.slug}`}>Ver como cliente</a>
          {'share' in navigator && <button className="btn small ghost" onClick={() => navigator.share({ title: `Marcar — ${salon.name}`, url: link }).catch(() => {})}>Partilhar</button>}
        </div>
        <QrBlock salon={salon} link={`https://agendacaju.com/#/s/${salon.slug}`} />
      </section>
      <section className="card stack">
        <h3>Receber as marcações no seu calendário</h3>
        <p className="muted small">Assine este link uma vez e cada marcação aparece no telemóvel. Pedidos pendentes aparecem com ⏳.</p>
        <CopyField label="Link do calendário (privado — não partilhe)" value={feed} />
        <a className="btn small" href={webcal}>Abrir no iPhone / Mac</a>
        <details>
          <summary>Como assinar no Google Calendar</summary>
          <ol className="small">
            <li>No computador, abra <b>calendar.google.com</b>.</li>
            <li>Ao lado de “Outros calendários”, toque em <b>+</b> → <b>A partir do URL</b>.</li>
            <li>Cole o link acima e confirme.</li>
            <li>Nas definições desse calendário, ative as <b>notificações</b>.</li>
          </ol>
          <p className="muted small">O Google atualiza calendários assinados de poucas em poucas horas; no iPhone a atualização é mais rápida.</p>
        </details>
        <button className="link small" onClick={newToken}>Gerar novo link</button>
      </section>
      <form className="card stack" onSubmit={save}>
        <h3>Lembrete e confirmação de presença</h3>
        <p className="muted small">Antes de cada marcação confirmada, a cliente recebe um lembrete e pode <b>confirmar a presença</b> ou <b>pedir para remarcar</b> com um toque. A resposta aparece na Agenda e recebe uma notificação. Envios entre as 9h e as 21h; pode desligar o lembrete de uma marcação na Agenda.</p>
        <label className="check"><input type="checkbox" checked={f.wa_reminders_enabled} onChange={(e) => setF({ ...f, wa_reminders_enabled: e.target.checked })} /> Enviar lembretes automáticos</label>
        <label>
          Enviar por
          <select value={f.reminder_channel} onChange={(e) => setF({ ...f, reminder_channel: e.target.value })}>
            {salon.wa_phone_number_id && <option value="whatsapp">WhatsApp (se a cliente não tiver telemóvel, vai por e-mail)</option>}
            <option value="email">E-mail</option>
          </select>
        </label>
        <label>
          Enviar
          <select value={f.wa_reminder_hours} onChange={num('wa_reminder_hours')}>
            {[12, 24, 36, 48].map((h) => <option key={h} value={h}>{h} horas antes</option>)}
          </select>
        </label>
        {f.reminder_channel === 'whatsapp' && salon.wa_confirm_status !== 'APPROVED' && (
          <p className="muted small">⏳ Os botões “Confirmo presença / Preciso remarcar” no WhatsApp ficam ativos assim que a Meta aprovar a mensagem. Até lá vai o lembrete normal, com o link.</p>
        )}
        <button className="btn primary">Guardar</button>
      </form>
      <form className="card stack" onSubmit={save}>
        <h3>📈 Medição de anúncios (Google)</h3>
        <p className="muted small">Para saber se os anúncios do Google trazem marcações. A página de marcação mostra um aviso de cookies e só ativa a etiqueta se a cliente aceitar. Nunca são enviados nomes, telemóveis ou e-mails.</p>
        <label>
          ID da etiqueta Google <span className="muted">(ex.: GTM-XXXXXXX ou AW-123456789)</span>
          <input value={f.google_tag_id} onChange={(e) => setF({ ...f, google_tag_id: e.target.value })} />
        </label>
        <label>
          Conversão “Marcação concluída” <span className="muted">(opcional, ex.: AW-123456789/AbC-dEf)</span>
          <input value={f.google_ads_conversion} onChange={(e) => setF({ ...f, google_ads_conversion: e.target.value })} />
        </label>
        <label>
          ID do site no Umami <span className="muted">(medição sem cookies, dados.agendacaju.com)</span>
          <input value={f.umami_website_id} onChange={(e) => setF({ ...f, umami_website_id: e.target.value })} />
        </label>
        <button className="btn primary">Guardar</button>
      </form>
      <form className="card stack" onSubmit={save}>
        <h3>🛍️ Venda de produtos</h3>
        <p className="muted small">Para espaços que também vendem produtos (cuidados pós-procedimento, cosmética…). Mostra o separador <b>Produtos</b>, com stock, e as vendas entram na Faturação.</p>
        <label className="check"><input type="checkbox" checked={f.sell_products} onChange={(e) => setF({ ...f, sell_products: e.target.checked })} /> Vendo produtos</label>
        <button className="btn primary">Guardar</button>
      </form>
      <form className="card stack" onSubmit={save}>
        <h3>💶 Moeda</h3>
        <p className="muted small">Usada nos preços da página de marcação, na Faturação e nos Produtos. Mudar a moeda não converte valores já guardados.</p>
        <label>
          Moeda
          <select value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>
            {Object.entries(CURRENCIES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
          </select>
        </label>
        <button className="btn primary">Guardar</button>
      </form>
      <form className="card stack" onSubmit={save}>
        <h3>Dados e regras</h3>
        {ok && <p className="notice">{ok}</p>}
        {error && <p className="alert">{error}</p>}
        <label>Nome<input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Telefone<input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        <label>Morada<input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></label>
        <label>
          Link do Google Maps <span className="muted">(opcional)</span>
          <input type="url" placeholder="https://maps.app.goo.gl/…" value={f.maps_url} onChange={(e) => setF({ ...f, maps_url: e.target.value })} />
          <span className="muted small">Vai na mensagem de confirmação da 1ª visita da cliente. Sem link, usamos a morada acima.</span>
        </label>
        <label>E-mail para avisos de pedidos<input type="email" value={f.notify_email} onChange={(e) => setF({ ...f, notify_email: e.target.value })} /></label>
        <div className="two">
          <label>Antecedência mínima (h)<input type="number" min={0} max={168} value={f.min_notice_hours} onChange={num('min_notice_hours')} /></label>
          <label>Marcar até (dias)<input type="number" min={1} max={365} value={f.max_days_ahead} onChange={num('max_days_ahead')} /></label>
          <label>Cancelar online até (h antes)<input type="number" min={0} max={168} value={f.cancel_limit_hours} onChange={num('cancel_limit_hours')} /></label>
          <label>
            Intervalo dos horários
            <select value={f.slot_step_min} onChange={num('slot_step_min')}>
              {[10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </label>
        </div>
        <button className="btn primary">Guardar</button>
      </form>
    </div>
  )
}

// ---------- WhatsApp da profissional (US-04) ----------
async function callFn(name, body) {
  const { data, error } = await sb.functions.invoke(name, { body })
  if (error) {
    let msg = error.message
    try { const j = await error.context.json(); msg = j.error ?? msg } catch { /* */ }
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}

function WhatsAppCard({ salon, reload }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function connect() {
    setBusy(true); setError('')
    try {
      const { url } = await callFn('wa-connect', { action: 'link' })
      location.href = url
    } catch (e) { setError(e.message); setBusy(false) }
  }
  async function disconnect() {
    if (!confirm('Desligar o WhatsApp deste salão? Os lembretes passam a ir por e-mail e os retornos automáticos param.')) return
    setBusy(true); setError('')
    try { await callFn('wa-connect', { action: 'disconnect' }); reload() } catch (e) { setError(e.message) }
    setBusy(false)
  }
  return (
    <section className="card stack">
      <h3>💬 WhatsApp do salão</h3>
      {error && <p className="alert">{error}</p>}
      {salon.wa_phone_number_id ? (
        <>
          <p className="notice small">Ligado ✓ — os lembretes, confirmações e retornos automáticos saem do WhatsApp do salão.</p>
          <button type="button" className="link small danger" disabled={busy} onClick={disconnect}>Desligar o WhatsApp</button>
        </>
      ) : (
        <>
          <p className="muted small">Ligue o seu número em 5 minutos: entra com o Facebook, escolhe o número e confirma com o código que chega por SMS. Pode continuar a usar a app WhatsApp Business no telemóvel. Enquanto não ligar, os lembretes vão por e-mail.</p>
          <button type="button" className="btn primary" disabled={busy} onClick={connect}>{busy ? 'A abrir…' : 'Ligar o meu WhatsApp'}</button>
        </>
      )}
    </section>
  )
}

function ReturnTemplateStatus({ salon, reload }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const st = salon.wa_return_status
  async function act(action) {
    setBusy(true); setMsg('')
    try { const r = await callFn('return-reminders', { action }); if (r?.status) setMsg(''); reload() } catch (e) { setMsg(e.message) }
    setBusy(false)
  }
  return (
    <div className="stack tight">
      {!st && <p className="muted small">Antes do primeiro envio automático, a Meta tem de aprovar a mensagem de retorno (minutos a 1 dia).</p>}
      {st && st !== 'APPROVED' && <p className="muted small">⏳ Mensagem de retorno: <b>{st === 'PENDING' ? 'em aprovação na Meta' : st}</b>. Os envios começam quando for aprovada.</p>}
      {st === 'APPROVED' && <p className="notice small">Mensagem de retorno aprovada pela Meta ✓</p>}
      {msg && <p className="alert small">{msg}</p>}
      <div className="row-actions">
        {!st || st === 'REJECTED' ? (
          <button type="button" className="btn small" disabled={busy} onClick={() => act('setup')}>Pedir aprovação à Meta</button>
        ) : st !== 'APPROVED' && (
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => act('status')}>Atualizar estado</button>
        )}
      </div>
    </div>
  )
}
