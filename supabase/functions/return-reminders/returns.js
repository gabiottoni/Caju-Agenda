// Retornos e manutenções (US-03) — partilhado entre o painel e a função return-reminders.
// Sem imports: este ficheiro também é copiado para supabase/functions/return-reminders/.

export const SITE = 'https://agendacaju.com'
export const GROUP_DAYS = 7 // procedimentos com retornos até 7 dias de diferença vão numa só mensagem

// "[Combo] Olhar de Festa" → "olhar-de-festa"; "[PACK] Sobrancelha + Buço" → "sobrancelha-buco"
export const slugServico = (n) =>
  n.replace(/\[[^\]]*\]/g, '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const dayNum = (iso) => { const [y, m, d] = iso.slice(0, 10).split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5 }
export const daysBetween = (a, b) => dayNum(b) - dayNum(a)
export const fDM = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`
export const firstName = (n) => (n ?? '').trim().split(/\s+/)[0] ?? ''

// nome do procedimento dentro de uma frase: "[PACK] Brow lamination" → "brow lamination"
export function procName(n) {
  const s = (n ?? '').replace(/\[[^\]]*\]/g, '').trim()
  return s.length > 1 && s[1] === s[1].toLowerCase() ? s[0].toLowerCase() + s.slice(1) : s
}

/**
 * rows: resultado de return_candidates (uma linha por cliente e serviço a marcar).
 * Junta, por cliente, os procedimentos com retornos até GROUP_DAYS dias de diferença
 * e devolve só os grupos cujo primeiro retorno ideal está a `notice` dias ou menos de `today`.
 */
export function groupReturns(rows, { today, notice }) {
  const byClient = new Map()
  for (const r of rows) {
    if (!byClient.has(r.client_id)) byClient.set(r.client_id, [])
    byClient.get(r.client_id).push(r)
  }
  const out = []
  for (const list of byClient.values()) {
    list.sort((a, b) => a.due_date.localeCompare(b.due_date))
    let cur = null
    for (const r of list) {
      if (cur && daysBetween(cur.items[0].due_date, r.due_date) <= GROUP_DAYS) cur.items.push(r)
      else {
        cur = { client_id: r.client_id, client_name: r.client_name, phone: r.phone, email: r.email, marketing_consent: r.marketing_consent, wa_opt_out: r.wa_opt_out, items: [r] }
        out.push(cur)
      }
    }
  }
  return out
    .filter((g) => !g.wa_opt_out && daysBetween(today, g.items[0].due_date) <= notice)
    .sort((a, b) => a.items[0].due_date.localeCompare(b.items[0].due_date) || a.client_name.localeCompare(b.client_name, 'pt'))
}

// "do retorno de brow lamination e de lash lifting" / "da manutenção de luzes e do retorno de lash lifting"
export function proceduresPhrase(items) {
  const art = (k) => (k === 'maintenance' ? 'da manutenção' : 'do retorno')
  const names = (list) => list.map((i) => procName(i.service_name))
  if (items.every((i) => i.return_kind === items[0].return_kind)) return `${art(items[0].return_kind)} de ${names(items).join(' e de ')}`
  return items.map((i) => `${art(i.return_kind)} de ${procName(i.service_name)}`).join(' e ')
}

// "Retorno ideal: 12/01" ou "Data ideal: brow lamination a 12/01, lash lifting a 15/01"
export function datesPhrase(items) {
  const label = items.every((i) => i.return_kind === 'return') ? 'Retorno ideal' : 'Data ideal'
  if (items.every((i) => i.due_date === items[0].due_date)) return `${label}: ${fDM(items[0].due_date)}`
  return `${label}: ${items.map((i) => `${procName(i.service_name)} a ${fDM(i.due_date)}`).join(', ')}`
}

export function bookingLink(salon, items) {
  const one = items.length === 1 ? items[0].target_service_name ?? items[0].service_name : null
  return `${SITE}/${one ? `?servico=${slugServico(one)}` : ''}#/s/${salon.slug}`
}

export const OPT_OUT_LINE = 'Responda PARAR se não quiser receber estes lembretes.'

// parâmetros do modelo "retorno_agenda" (iguais ao texto manual)
export function returnParams(salon, group) {
  return {
    nome: firstName(group.client_name).slice(0, 40),
    procedimentos: proceduresPhrase(group.items).slice(0, 200),
    salao: salon.name.slice(0, 60),
    data: datesPhrase(group.items).slice(0, 200),
    link: bookingLink(salon, group.items),
  }
}

export const RETURN_TEMPLATE_TEXT =
  'Olá {{nome}}! 🌿 Está a chegar a altura {{procedimentos}} no {{salao}}.\n📅 {{data}}\n\nPode marcar aqui: {{link}}'

export function returnMessage(salon, group) {
  const p = returnParams(salon, group)
  return `${RETURN_TEMPLATE_TEXT.replace(/\{\{(\w+)\}\}/g, (_, k) => p[k])}\n\n${OPT_OUT_LINE}`
}
