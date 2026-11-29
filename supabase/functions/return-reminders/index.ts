// return-reminders — mensagens de retorno/manutenção (US-03), modo automático.
//
// Cron diário (x-admin-token): para cada salão com return_mode = 'auto', WhatsApp ligado e o modelo
// "retorno_agenda" aprovado, envia uma mensagem por cliente (procedimentos com retornos até 7 dias de
// diferença vão juntos) às clientes que AUTORIZARAM marketing e não pediram para não receber (RGPD).
// Cada envio fica em return_contacts e nunca se repete para o mesmo retorno.
//
// Pelo painel (JWT da dona):
//   POST {"action":"setup"}  -> submete o modelo de marketing "retorno_agenda" à Meta
//   POST {"action":"status"} -> atualiza o estado do modelo (APPROVED / PENDING / REJECTED)
//
// Segredo necessário: KAPSO_API_KEY. O texto e o agrupamento vêm de returns.js (o mesmo do painel).
import { createClient } from "npm:@supabase/supabase-js@2";
import { groupReturns, returnParams, RETURN_TEMPLATE_TEXT, OPT_OUT_LINE, GROUP_DAYS } from "./returns.js";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const META = "https://api.kapso.ai/meta/whatsapp/v24.0";
const TEMPLATE = "retorno_agenda";
const LANG = "pt_PT";
const SEND_FROM_HOUR = 10;
const SEND_TO_HOUR = 20;
const MAX_POR_DIA = 25;
const MAX_ATRASO_DIAS = 7; // no automático não manda retornos já muito passados (ficam no manual)
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const EXAMPLES: Record<string, string> = {
  nome: "Ana", procedimentos: "do retorno de brow lamination", salao: "Caju Studio",
  data: "Retorno ideal: 12/01", link: "https://agendacaju.com/?servico=brow-lamination#/s/caju-studio",
};

async function kapso(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("KAPSO_API_KEY");
  if (!key) throw new Error("Falta o segredo KAPSO_API_KEY no Supabase.");
  const r = await fetch(`${META}${path}`, { ...init, headers: { "X-API-Key": key, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error([body?.error?.message ?? body?.message ?? `Kapso ${r.status}`, body?.error?.error_user_msg].filter(Boolean).join(" — "));
  return body;
}
const cfg = async (k: string) => (await sb.from("app_config").select("value").eq("key", k).maybeSingle()).data?.value as string | undefined;
const json = (b: unknown, status = 200) => Response.json(b, { status, headers: CORS });
const localDay = (tz: string, d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const localHour = (tz: string) => Number(new Intl.DateTimeFormat("pt-PT", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
const shift = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

function waNumber(phone: string | null, currency: string) {
  let n = (phone ?? "").replace(/\D/g, "");
  if (n.startsWith("00")) n = n.slice(2);
  if (n.length === 9 && n.startsWith("9")) n = "351" + n;
  else if (currency === "BRL" && (n.length === 10 || n.length === 11)) n = "55" + n;
  return n.length >= 11 ? n : null;
}

async function setup(s: any) {
  if (!s.wa_waba_id) throw new Error("Ligue primeiro o WhatsApp do salão.");
  const r: any = await kapso(`/${s.wa_waba_id}/message_templates`, {
    method: "POST",
    body: JSON.stringify({ name: TEMPLATE, category: "MARKETING", language: LANG, parameter_format: "NAMED",
      components: [
        { type: "BODY", text: RETURN_TEMPLATE_TEXT, example: { body_text_named_params: Object.entries(EXAMPLES).map(([param_name, example]) => ({ param_name, example })) } },
        { type: "FOOTER", text: OPT_OUT_LINE },
      ] }),
  });
  await sb.from("salons").update({ wa_return_template: TEMPLATE, wa_return_status: r?.status ?? "PENDING" }).eq("id", s.id);
  return { status: r?.status ?? "PENDING" };
}

async function status(s: any) {
  if (!s.wa_waba_id) return { status: null };
  const r: any = await kapso(`/${s.wa_waba_id}/message_templates?name=${s.wa_return_template ?? TEMPLATE}`);
  const st = r?.data?.find((t: any) => t.name === (s.wa_return_template ?? TEMPLATE))?.status ?? null;
  if (st && st !== s.wa_return_status) await sb.from("salons").update({ wa_return_status: st }).eq("id", s.id);
  return { status: st };
}

async function runSalon(s: any) {
  const tz = s.timezone ?? "Europe/Lisbon";
  const hour = localHour(tz);
  if (hour < SEND_FROM_HOUR || hour >= SEND_TO_HOUR) return { skipped: "fora do horário" };
  if (s.wa_return_status !== "APPROVED") {
    const st = (await status(s).catch(() => ({ status: null }))).status;
    if (st !== "APPROVED") return { skipped: `modelo de retorno não aprovado (${st ?? "sem modelo"})` };
  }
  const today = localDay(tz);
  const notice = s.return_notice_days ?? 5;
  const { data: rows, error } = await sb.rpc("return_candidates", { p_salon: s.id, p_from: shift(today, -MAX_ATRASO_DIAS), p_to: shift(today, notice + GROUP_DAYS) });
  if (error) throw error;
  const { count } = await sb.from("return_contacts").select("id", { count: "exact", head: true }).eq("salon_id", s.id).eq("channel", "api").eq("status", "sent").gte("created_at", today + "T00:00:00Z");
  let left = Math.max(0, MAX_POR_DIA - (count ?? 0));
  const out = [];
  for (const g of groupReturns(rows ?? [], { today, notice })) {
    if (!left) break;
    if (!g.marketing_consent) continue; // RGPD: sem consentimento fica para o envio manual
    const to = waNumber(g.phone, s.currency);
    if (!to) continue;
    const p = returnParams(s, g);
    let st = "sent", err: string | null = null;
    try {
      await kapso(`/${s.wa_phone_number_id}/messages`, {
        method: "POST",
        body: JSON.stringify({ messaging_product: "whatsapp", to, type: "template",
          template: { name: s.wa_return_template ?? TEMPLATE, language: { code: LANG }, components: [{ type: "body", parameters: Object.entries(p).map(([k, v]) => ({ type: "text", parameter_name: k, text: v })) }] } }),
      });
      left--;
    } catch (e) { st = "failed"; err = String((e as Error).message).slice(0, 300); }
    const rowsIns = g.items.map((i: any) => ({ salon_id: s.id, client_id: g.client_id, target_service_id: i.target_service_id, due_date: i.due_date, status: st, channel: "api", error: err, message: JSON.stringify(p) }));
    await sb.from("return_contacts").upsert(rowsIns, { onConflict: "client_id,target_service_id,due_date" });
    out.push({ client: g.client_id, status: st, error: err });
  }
  return { sent: out };
}

async function run() {
  const { data: salons } = await sb.from("salons").select("*").eq("return_mode", "auto").not("wa_phone_number_id", "is", null);
  const out: Record<string, unknown> = {};
  for (const s of salons ?? []) out[s.slug] = await runSalon(s).catch((e) => ({ error: String(e.message) }));
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.headers.get("x-admin-token")) {
      const token = await cfg("admin_token");
      if (!token || req.headers.get("x-admin-token") !== token) return new Response("Não autorizado", { status: 401 });
      return json(await run());
    }
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return json({ error: "Sessão inválida" }, 401);
    const { data: list } = await sb.from("salons").select("*").eq("owner_id", u.user.id).order("created_at");
    const s = list?.[0];
    if (!s) return json({ error: "Salão não encontrado" }, 404);
    const body = await req.json().catch(() => ({}));
    if (body.action === "setup") return json(await setup(s));
    if (body.action === "status") return json(await status(s));
    return json({ error: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("return-reminders erro:", e);
    return json({ error: String((e as Error).message) }, 500);
  }
});
