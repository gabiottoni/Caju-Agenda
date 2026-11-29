import { useEffect, useState } from 'react'
import { sb, fShort, fTime, fDay, bookingLabel, isoDate, addDays, waLink, waNumber, errMsg } from './lib.js'
import { groupReturns, returnMessage, daysBetween, fDM, procName, GROUP_DAYS } from './returns.js'
import { CampaignsTab } from './Campaigns.jsx'

const STATUS = {
  sent: ['Enviado ✓', 'ok'],
  failed: ['Falhou', 'bad'],
  skipped: ['Não enviado', 'muted'],
}

// Histórico dos lembretes automáticos por WhatsApp + os que estão programados
export function MessagesTab({ salon, openClient, clients, reload }) {
  const [sub, setSub] = useState(() => { try { return localStorage.getItem('caju.msgTab') || 'returns' } catch { return 'returns' } })
  const pick = (k) => { setSub(k); try { localStorage.setItem('caju.msgTab', k) } catch { /* */ } }
  return (
    <div className="stack">
      <div className="cal-switch" role="tablist">
        {[['returns', 'Retornos'], ['reminders', 'Lembretes'], ['campaigns', 'Campanhas']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={sub === k} className={sub === k ? 'on' : ''} onClick={() => pick(k)}>{l}</button>
        ))}
      </div>
      {sub === 'campaigns' ? <CampaignsTab salon={salon} clients={clients} reload={reload} /> : sub === 'returns' ? <Returns salon={salon} openClient={openClient} /> : <Reminders salon={salon} openClient={openClient} />}
    </div>
  )
}

function Reminders({ salon, openClient }) {
  const [sent, setSent] = useState(null)
  const [next, setNext] = useState([])

  useEffect(() => {
    const since = new Date(Date.now() - 90 * 864e5).toISOString()
    sb.from('bookings').select('id, client_id, client_name, client_phone, starts_at, service_name, services, reminder_sent_at, wa_reminder_status, wa_reminder_error, status')
      .eq('salon_id', salon.id).not('reminder_sent_at', 'is', null).gte('reminder_sent_at', since)
      .order('reminder_sent_at', { ascending: false }).limit(300)
      .then(({ data }) => setSent(data ?? []))
    sb.from('bookings').select('id, client_id, client_name, client_phone, starts_at, service_name, services')
      .eq('salon_id', salon.id).eq('status', 'confirmed').eq('wa_reminder', true).is('reminder_sent_at', null)
      .not('client_phone', 'is', null).gt('starts_at', new Date().toISOString())
      .order('starts_at').limit(50)
      .then(({ data }) => setNext(data ?? []))
  }, [salon.id])

  if (!salon.wa_phone_number_id) return <p className="empty">Os lembretes por WhatsApp ainda não estão ligados a este salão.</p>
  if (sent === null) return <p className="muted">A carregar…</p>

  const total = sent.filter((m) => m.wa_reminder_status === 'sent').length
  const failed = sent.filter((m) => m.wa_reminder_status === 'failed').length
  const sendAt = (b) => new Date(new Date(b.starts_at).getTime() - salon.wa_reminder_hours * 36e5)

  return (
    <div className="stack">
      {!salon.wa_reminders_enabled && (
        <p className="notice small">Os lembretes automáticos estão <b>desligados</b>. Ligue-os em Definições → Lembretes automáticos por WhatsApp.</p>
      )}
      <p className="muted small">Últimos 90 dias: <b>{total}</b> enviado{total === 1 ? '' : 's'}{failed > 0 && <> · <b>{failed}</b> falhou</>}. Mostra os lembretes automáticos; as mensagens que envia à mão pelo botão WhatsApp não ficam aqui.</p>

      {salon.wa_reminders_enabled && next.length > 0 && (
        <section className="stack tight">
          <h3>Programados</h3>
          <div className="history">
            {next.map((b) => (
              <div key={b.id} className="hist-row">
                <span className="hist-date">{fShort(sendAt(b))}<span className="muted small"> {fTime(sendAt(b))}</span></span>
                <span className="grow">
                  <button className="link name-link" onClick={() => b.client_id && openClient(b.client_id)}>{b.client_name}</button>
                  <span className="muted small"> · {bookingLabel(b)} · {fDay(b.starts_at)} {fTime(b.starts_at)}</span>
                </span>
              </div>
            ))}
          </div>
          <span className="muted small">Hora aproximada; só sai entre as 9h e as 21h.</span>
        </section>
      )}

      <section className="stack tight">
        <h3>Enviados</h3>
        {sent.length === 0 ? (
          <p className="empty">Ainda nenhum lembrete enviado.</p>
        ) : (
          <div className="history">
            {sent.map((m) => {
              const [label, cls] = STATUS[m.wa_reminder_status] ?? ['—', 'muted']
              return (
                <div key={m.id} className="hist-row">
                  <span className="hist-date">{fShort(m.reminder_sent_at)}<span className="muted small"> {fTime(m.reminder_sent_at)}</span></span>
                  <span className="grow">
                    <button className="link name-link" onClick={() => m.client_id && openClient(m.client_id)}>{m.client_name}</button>
                    <span className="muted small"> · lembrete de {fDay(m.starts_at)} {fTime(m.starts_at)}</span>
                    {m.wa_reminder_error && <span className="small muted block">{m.wa_reminder_error}</span>}
                  </span>
                  <span className={`small rem ${cls}`}>{label}</span>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

// ---------- US-03: clientes a contactar para retorno / manutenção ----------
function Returns({ salon, openClient }) {
  const [groups, setGroups] = useState(null)
  const [error, setError] = useState('')
  const [done, setDone] = useState(() => new Set())
  const [onlyConsent, setOnlyConsent] = useState(false)
  const [hasConfig, setHasConfig] = useState(true)
  const today = isoDate(new Date())
  const notice = salon.return_notice_days ?? 5
  const auto = salon.return_mode === 'auto'

  async function load() {
    setError('')
    const [{ data, error }, { count }] = await Promise.all([
      sb.rpc('return_candidates', { p_salon: salon.id, p_from: isoDate(addDays(new Date(), -90)), p_to: isoDate(addDays(new Date(), notice + GROUP_DAYS)) }),
      sb.from('services').select('id', { count: 'exact', head: true }).eq('salon_id', salon.id).neq('return_kind', 'none'),
    ])
    if (error) { setError(errMsg(error)); setGroups([]); return }
    setHasConfig((count ?? 0) > 0)
    setGroups(groupReturns(data ?? [], { today, notice }))
  }
  useEffect(() => { load() }, [salon.id, notice]) // eslint-disable-line react-hooks/exhaustive-deps

  async function mark(g, status, message) {
    const rows = g.items.map((i) => ({ salon_id: salon.id, client_id: g.client_id, target_service_id: i.target_service_id, due_date: i.due_date, status, channel: 'manual', message: message ?? null }))
    const { error } = await sb.from('return_contacts').upsert(rows, { onConflict: 'client_id,target_service_id,due_date' })
    if (error) return setError(errMsg(error))
    setDone((s) => new Set([...s, g.client_id + g.items[0].due_date]))
  }

  if (groups === null) return <p className="muted">A carregar…</p>
  const list = groups.filter((g) => !done.has(g.client_id + g.items[0].due_date) && (!onlyConsent || g.marketing_consent))

  return (
    <div className="stack">
      {error && <p className="alert">{error}</p>}
      {!hasConfig && <p className="notice small">Ainda nenhum serviço tem retorno ou manutenção. Defina o intervalo de cada serviço em <b>Serviços → Editar → Retorno ou manutenção</b>.</p>}
      <p className="muted small">
        Clientes que devem voltar nos próximos <b>{notice} dias</b> (ou que já passaram do retorno ideal) e ainda não têm marcação.
        {auto ? ' Modo automático: as que aceitaram marketing recebem a mensagem sozinhas; as restantes ficam aqui para decidir.' : ' Modo manual: “Enviar” abre o seu WhatsApp com a mensagem pronta.'}
      </p>
      <label className="check small"><input type="checkbox" checked={onlyConsent} onChange={(e) => setOnlyConsent(e.target.checked)} /> Só clientes que aceitaram marketing</label>
      {list.length === 0 && <p className="empty">Nenhuma cliente a contactar por agora 🌿</p>}
      <div className="stack tight">
        {list.map((g) => {
          const first = g.items[0]
          const late = daysBetween(first.due_date, today)
          const msg = returnMessage(salon, g)
          const canWa = waNumber(g.phone)?.length >= 11
          return (
            <div key={g.client_id + first.due_date} className="card stack tight">
              <div className="service-admin">
                <div className="grow">
                  <button className="link name-link" onClick={() => openClient(g.client_id)}><strong>{g.client_name}</strong></button>
                  <span className="muted small block">
                    {g.items.map((i) => `${procName(i.service_name)} · ${i.return_kind === 'maintenance' ? 'manutenção' : 'retorno'} ideal ${fDM(i.due_date)}`).join(' — ')}
                  </span>
                  <span className="small block">
                    {late > 0 ? <b>{late} dia{late === 1 ? '' : 's'} depois do ideal</b> : late === 0 ? <b>Hoje é o dia ideal</b> : `Faltam ${-late} dia${late === -1 ? '' : 's'}`}
                    {' · '}última visita {fDM(first.last_done)}
                  </span>
                  {!g.marketing_consent && <span className="tag warn">Sem consentimento de marketing</span>}
                  {auto && g.marketing_consent && <span className="tag">Envio automático</span>}
                </div>
              </div>
              <details>
                <summary className="small">Ver mensagem</summary>
                <p className="small pre">{msg}</p>
              </details>
              <div className="row-actions">
                {canWa ? (
                  <a className="btn small primary" href={waLink(g.phone, msg)} target="_blank" rel="noreferrer" onClick={() => mark(g, 'contacted', msg)}>Enviar pelo WhatsApp</a>
                ) : (
                  <span className="muted small">Sem telemóvel válido{g.email ? ` · ${g.email}` : ''}</span>
                )}
                <button className="btn small ghost" onClick={() => mark(g, 'contacted')}>Contactada</button>
                <button className="btn small ghost" onClick={() => mark(g, 'dismissed')}>Dispensar</button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
