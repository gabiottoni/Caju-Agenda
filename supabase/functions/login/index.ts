// login — entrada no painel com limite de tentativas (segurança, dez/2026).
// 5 tentativas falhadas em 15 minutos (pelo mesmo e-mail ou pelo mesmo IP) bloqueiam o login durante 15 minutos.
// A palavra-passe é verificada aqui, no servidor; o painel recebe a sessão e guarda-a.
//
//   POST { email, password } -> { access_token, refresh_token } | { error, retry_in_min }
//
// Os IPs ficam guardados só como hash (_ip_hash). Tentativas com mais de 1 dia são apagadas.
import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const MAX = 5;
const WINDOW_MIN = 15;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, status = 200) => Response.json(b, { status, headers: CORS });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { email, password } = await req.json().catch(() => ({}));
    const emailKey = String(email ?? "").trim().toLowerCase();
    if (!emailKey || !password) return json({ error: "Escreva o e-mail e a palavra-passe." }, 400);

    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "";
    const { data: ipHash } = await admin.rpc("_ip_hash", { p_ip: ip });
    const { data: attemptId, error: e1 } = await admin.rpc("login_attempt_begin", { p_email: emailKey, p_ip_hash: ipHash ?? null, p_max: MAX, p_window_min: WINDOW_MIN });
    if (e1) throw e1;
    if (attemptId == null) {
      // bloqueado: diz quanto falta, a contar da falha mais antiga das últimas 5
      const since = new Date(Date.now() - WINDOW_MIN * 60e3).toISOString();
      let q = admin.from("login_attempts").select("created_at").eq("ok", false).gte("created_at", since).order("created_at", { ascending: false }).limit(MAX);
      q = ipHash ? q.or(`email_key.eq.${JSON.stringify(emailKey)},ip_hash.eq.${ipHash}`) : q.eq("email_key", emailKey);
      const { data: fails } = await q;
      const oldest = fails?.length ? new Date(fails[fails.length - 1].created_at).getTime() : Date.now();
      const retry = Math.max(1, Math.ceil((oldest + WINDOW_MIN * 60e3 - Date.now()) / 60e3));
      return json({ error: `Muitas tentativas. Por segurança, o login está bloqueado. Tente de novo daqui a ${retry} minuto${retry === 1 ? "" : "s"}.`, retry_in_min: retry }, 429);
    }

    const pub = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await pub.auth.signInWithPassword({ email: emailKey, password });
    await admin.from("login_attempts").delete().lt("created_at", new Date(Date.now() - 864e5).toISOString());

    if (error) {
      const { count } = await admin.from("login_attempts").select("id", { count: "exact", head: true }).eq("email_key", emailKey).eq("ok", false).gte("created_at", new Date(Date.now() - WINDOW_MIN * 60e3).toISOString());
      const left = MAX - (count ?? MAX);
      const base = /not confirmed/i.test(error.message) ? "Confirme primeiro o e-mail (veja a sua caixa de entrada)." : "E-mail ou palavra-passe incorretos.";
      return json({ error: left > 0 ? `${base} Restam ${left} tentativa${left === 1 ? "" : "s"}.` : `${base} O login fica bloqueado durante ${WINDOW_MIN} minutos.` }, 401);
    }
    // sucesso: marca esta tentativa como boa e limpa as falhas deste e-mail
    await admin.from("login_attempts").update({ ok: true }).eq("id", attemptId);
    await admin.from("login_attempts").delete().eq("email_key", emailKey).eq("ok", false);
    return json({ access_token: data.session!.access_token, refresh_token: data.session!.refresh_token });
  } catch (e) {
    console.error("login erro:", e);
    return json({ error: "Não foi possível entrar agora. Tente de novo." }, 500);
  }
});
