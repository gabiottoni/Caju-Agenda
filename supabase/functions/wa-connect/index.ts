// wa-connect — a profissional liga o próprio WhatsApp ao salão (US-04), pelo fluxo da Meta (Embedded Signup)
// através dos "setup links" da Kapso. Chamado pelo painel com a sessão da dona (JWT).
//
//   POST {"action":"link"}        -> cria (uma vez) o cliente na Kapso e devolve { url } do setup link
//   POST {"action":"finish", setup_link_id, phone_number_id, business_account_id}
//                                 -> confirma que o link é deste salão, guarda o número, liga o webhook
//                                    e submete à Meta os modelos de lembrete e de confirmação
//   POST {"action":"disconnect"}  -> desliga o número (lembretes passam a e-mail, retornos a manual)
//
// Segredo necessário: KAPSO_API_KEY.
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const PLATFORM = "https://api.kapso.ai/platform/v1";
const META = "https://api.kapso.ai/meta/whatsapp/v24.0";
const SITE = "https://agendacaju.com";
const WEBHOOK = `${Deno.env.get("SUPABASE_URL")}/functions/v1/wa-webhook`;
const LANG = "pt_PT";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };

// mesmos modelos do send-reminders
const TEMPLATE_TEXT =
  "Olá {{nome}}! 🌿 Lembrete da sua marcação no {{salao}}:\n📅 {{quando}} às {{hora}}\n💆 {{servico}}\n\nPara ver, remarcar ou cancelar: {{link}}\n\nAté já!";
const CONFIRM_TEMPLATE = "confirmar_marcacao";
const CONFIRM_TEXT =
  "Olá {{nome}}! 🌿 Lembrete da sua marcação no {{salao}}:\n📅 {{quando}} às {{hora}}\n💆 {{servico}}\n\nPode confirmar a sua presença carregando no botão abaixo. Para ver os detalhes, remarcar ou cancelar: {{link}}\n\nAté já!";
const CONFIRM_BUTTONS = ["Confirmo presença", "Preciso remarcar"];
const examples = (salon: string) => ({ nome: "Ana", salao: salon, quando: "amanhã, sábado 21/11", hora: "10:30", servico: "Sobrancelha + Buço", link: `${SITE}/#/m/1700df80-cec2-4596-b81f-2e70227c0255` });

async function kapso(url: string, init: RequestInit = {}) {
  const key = Deno.env.get("KAPSO_API_KEY");
  if (!key) throw new Error("Falta o segredo KAPSO_API_KEY no Supabase.");
  const r = await fetch(url, { ...init, headers: { "X-API-Key": key, "Content-Type": "application/json", ...(init.headers ?? {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error([body?.error?.message ?? (typeof body?.error === "string" ? body.error : null) ?? body?.message ?? `Kapso ${r.status}`, body?.error?.error_user_msg].filter(Boolean).join(" — "));
  return body;
}
const cfg = async (k: string) => (await sb.from("app_config").select("value").eq("key", k).maybeSingle()).data?.value as string | undefined;
const json = (b: unknown, status = 200) => Response.json(b, { status, headers: CORS });

async function ownSalon(req: Request) {
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
  const { data: u } = await sb.auth.getUser(jwt);
  if (!u?.user) throw Object.assign(new Error("Sessão inválida"), { status: 401 });
  const { data } = await sb.from("salons").select("*").eq("owner_id", u.user.id).order("created_at");
  if (!data?.length) throw Object.assign(new Error("Salão não encontrado"), { status: 404 });
  return data[0];
}

async function customerId(s: any) {
  if (s.kapso_customer_id) return s.kapso_customer_id as string;
  const r = await kapso(`${PLATFORM}/customers`, { method: "POST", body: JSON.stringify({ customer: { name: s.name, external_customer_id: s.id } }) });
  const id = r?.data?.id ?? r?.id;
  if (!id) throw new Error("A Kapso não devolveu o cliente.");
  await sb.from("salons").update({ kapso_customer_id: id }).eq("id", s.id);
  return id as string;
}

async function link(s: any) {
  const cid = await customerId(s);
  const r = await kapso(`${PLATFORM}/customers/${cid}/setup_links`, {
    method: "POST",
    body: JSON.stringify({ setup_link: {
      success_redirect_url: `${SITE}/?wa=ok`,
      failure_redirect_url: `${SITE}/?wa=erro`,
      allowed_connection_types: ["coexistence", "dedicated"],
      language: "pt",
      theme_config: { primary_color: "#2f5d50" },
    } }),
  });
  const url = r?.data?.url ?? r?.url;
  if (!url) throw new Error("A Kapso não devolveu o link de ligação.");
  return { url };
}

async function submitTemplates(s: any, waba: string) {
  const ex = examples(s.name);
  const named = (keys: string[]) => keys.map((param_name) => ({ param_name, example: (ex as any)[param_name] }));
  const keys = ["nome", "salao", "quando", "hora", "servico", "link"];
  const out: Record<string, unknown> = {};
  out.lembrete = await kapso(`${META}/${waba}/message_templates`, { method: "POST", body: JSON.stringify({
    name: s.wa_template ?? "lembrete_marcacao", category: "UTILITY", language: LANG, parameter_format: "NAMED",
    components: [{ type: "BODY", text: TEMPLATE_TEXT, example: { body_text_named_params: named(keys) } }],
  }) }).catch((e) => ({ error: String(e.message) }));
  const c: any = await kapso(`${META}/${waba}/message_templates`, { method: "POST", body: JSON.stringify({
    name: CONFIRM_TEMPLATE, category: "UTILITY", language: LANG, parameter_format: "NAMED",
    components: [
      { type: "BODY", text: CONFIRM_TEXT, example: { body_text_named_params: named(keys) } },
      { type: "BUTTONS", buttons: CONFIRM_BUTTONS.map((text) => ({ type: "QUICK_REPLY", text })) },
    ],
  }) }).catch((e) => ({ error: String(e.message) }));
  out.confirmar = c;
  if (!c?.error) await sb.from("salons").update({ wa_confirm_template: CONFIRM_TEMPLATE, wa_confirm_status: c?.status ?? "PENDING" }).eq("id", s.id);
  return out;
}

async function finish(s: any, body: any) {
  const { setup_link_id, phone_number_id, business_account_id } = body ?? {};
  if (!setup_link_id || !phone_number_id) throw new Error("Faltam dados da ligação.");
  if (!s.kapso_customer_id) throw new Error("Este salão não pediu nenhuma ligação.");
  // o link tem de pertencer ao cliente Kapso deste salão
  const r = await kapso(`${PLATFORM}/customers/${s.kapso_customer_id}/setup_links`);
  const mine = (r?.data ?? []).find((l: any) => l.id === setup_link_id);
  if (!mine) throw new Error("Ligação não encontrada para este salão.");
  const { data: other } = await sb.from("salons").select("id").eq("wa_phone_number_id", phone_number_id).neq("id", s.id).maybeSingle();
  if (other) throw new Error("Este número já está ligado a outro salão.");
  await sb.from("salons").update({ wa_phone_number_id: phone_number_id, wa_waba_id: business_account_id ?? s.wa_waba_id, reminder_channel: "whatsapp", wa_return_status: null }).eq("id", s.id);
  const out: Record<string, unknown> = {};
  const secret = await cfg("kapso_webhook_secret");
  if (secret) {
    out.webhook = await kapso(`${PLATFORM}/whatsapp/phone_numbers/${phone_number_id}/webhooks`, {
      method: "POST",
      body: JSON.stringify({ whatsapp_webhook: { kind: "kapso", url: WEBHOOK, events: ["whatsapp.message.received"], secret_key: secret } }),
    }).catch((e) => ({ error: String(e.message) }));
  }
  if (business_account_id) out.templates = await submitTemplates({ ...s, wa_waba_id: business_account_id }, business_account_id);
  return { ok: true, ...out };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const s = await ownSalon(req);
    const body = await req.json().catch(() => ({}));
    if (body.action === "link") return json(await link(s));
    if (body.action === "finish") return json(await finish(s, body));
    if (body.action === "disconnect") {
      await sb.from("salons").update({ wa_phone_number_id: null, reminder_channel: "email", return_mode: "manual" }).eq("id", s.id);
      return json({ ok: true });
    }
    return json({ error: "ação desconhecida" }, 400);
  } catch (e) {
    console.error("wa-connect erro:", e);
    return json({ error: String((e as Error).message) }, (e as any).status ?? 500);
  }
});
