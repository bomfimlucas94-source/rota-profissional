// Central → Janelas dos pacientes: nomes de pacientes das visitas dos últimos N dias (tabela public.visitas_simpliroute),
// separados por equipe (enfermagem / médica), para a pessoa escolher o nome na lista em vez de digitar.
// Só responde a quem tem sessão válida da Central (eq_check). A leitura da tabela usa a chave de serviço, aqui dentro.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const chave = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
// mesma regra do Roteador: enfermagem = enf_visit, avaliação e admissão; médica = med_visit (cópias sem tipo contam como médicas)
const ehEnf = (t: string) => /^(enf_visit|avaliacao|admissao)/.test(t);
const ehMed = (t: string) => t === "" || t.startsWith("med_visit");

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { token, dias } = await req.json().catch(() => ({}));
    if (!token) return out({ ok: false, erro: "Pedido inválido." });
    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    const n = Math.max(1, Math.min(180, Math.floor(+dias || 90)));
    const desde = new Date(Date.now() - n * 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const enf = new Map<string, string>(), med = new Map<string, string>();
    for (let off = 0; off < 50000; off += 1000) {
      const r = await fetch(`${URL_}/rest/v1/visitas_simpliroute?select=titulo,tipo&dia=gte.${desde}&order=dia.desc`, {
        headers: { apikey: SRV, Authorization: "Bearer " + SRV, Range: `${off}-${off + 999}` },
      });
      if (!r.ok) return out({ ok: false, erro: "Não consegui ler as visitas (" + r.status + ")." });
      const L: any[] = await r.json();
      for (const v of L) {
        const nome = String(v.titulo || "").trim(), t = String(v.tipo || "");
        if (!nome) continue;
        const k = chave(nome);
        if (ehEnf(t)) { if (!enf.has(k)) enf.set(k, nome); }
        else if (ehMed(t)) { if (!med.has(k)) med.set(k, nome); }
      }
      if (L.length < 1000) break;
    }
    const lista = (m: Map<string, string>) => [...m.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));
    return out({ ok: true, dias: n, enfermagem: lista(enf), medica: lista(med) });
  } catch (e) {
    return out({ ok: false, erro: String((e as Error)?.message || e) });
  }
});
