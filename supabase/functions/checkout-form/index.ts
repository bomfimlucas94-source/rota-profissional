// Minha Rota · formulário de check-out do SimpliRoute (campos extras por tipo de visita).
// campos: lista dos campos ativos (menu, texto e número) com os tipos de visita em que aparecem.
// salvar: grava as respostas na visita do motorista, depois do check-out (o SimpliRoute guarda em extra_field_values).
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SR = "https://api.simpliroute.com";

async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
let TK = "";
async function tok() { if (!TK) { const t = await rpc("srv_sr_tokens", {}); TK = t?.conta || ""; if (!TK) throw new Error("Integração com o SimpliRoute não configurada."); } return TK; }
async function sr(metodo: string, path: string, corpo?: unknown) {
  const r = await fetch(SR + path, { method: metodo, headers: { Authorization: "Token " + (await tok()), "Content-Type": "application/json" }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const txt = await r.text();
  let j: any = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
  if (!r.ok) throw new Error("SimpliRoute " + r.status);
  return j;
}
let CAMPOS: { t: number; l: any[] } = { t: 0, l: [] };
async function campos() {
  if (Date.now() - CAMPOS.t < 3600e3 && CAMPOS.l.length) return CAMPOS.l;
  const l = (await sr("GET", "/v1/accounts/extra-fields/")) || [];
  CAMPOS = { t: Date.now(), l: l.filter((f: any) => f.enable && ["DDW", "STX", "NUM"].includes(f.type) && (f.visit_types || []).length)
    .sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0))
    .map((f: any) => ({ key: f.key, label: f.label, type: f.type, quando: f.checkout_type, options: (f.options || []).map((o: any) => String(o)), tipos: f.visit_types })) };
  return CAMPOS.l;
}
const nz = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/^\s*(dra?|enfa?|enf\.?a|fisio|ft)\.?\s+/, "").replace(/\s+/g, " ").trim();
// tipo da visita; cópia sem tipo: deduz pelo profissional (Dr./Dra. = médica, Enf./Enfa. = enfermagem)
function tipoEfetivo(tipo: string, prof: string) {
  if (tipo) return tipo;
  if (/^\s*dra?\b/i.test(prof)) return "med_visit";
  if (/^\s*enf/i.test(prof)) return "enf_visit";
  return "";
}
function aplicaveis(l: any[], tipo: string, status: string) {
  return l.filter((f) => f.tipos.includes(tipo) && (f.quando === "S&F" || (status === "completed" ? f.quando === "OK" : f.quando === "NOK")));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));
    const me = await rpc("srv_mot", { p_token: b.token });
    if (!me?.id) return out({ ok: false, erro: "sessao" });
    if (b.acao === "campos") return out({ ok: true, campos: await campos() });
    if (b.acao !== "salvar") return out({ ok: false, erro: "Ação desconhecida." });
    if (me.leitura) return out({ ok: false, erro: "Visualização da Logística: aqui só dá para ver." });
    const v = await sr("GET", `/v1/routes/visits/${+b.visita}/`);
    if (!v || +v.driver !== +me.sr_id) return out({ ok: false, erro: "Visita não encontrada na sua rota." });
    if (!["completed", "failed"].includes(v.status)) return out({ ok: false, erro: "Faça o check-out da visita antes." });
    const l = await campos();
    const opProf = (l.find((f) => f.key === "nome_profissional")?.options || []) as string[];
    const nomeNota = String(v.notes || "").split("|")[1] || "";
    const profNota = opProf.find((o) => nz(o) === nz(nomeNota)) || "";
    const ext = b.extras && typeof b.extras === "object" ? b.extras : {};
    const tipo = tipoEfetivo(String(v.visit_type || ""), String(ext.nome_profissional || profNota));
    const fs = aplicaveis(l, tipo, v.status);
    const json: Record<string, unknown> = {};
    for (const f of fs) {
      let x = ext[f.key];
      if (f.key === "nome_profissional" && !x) x = profNota;
      if (x === undefined || x === null || String(x).trim() === "") continue;
      if (f.type === "DDW") { if (!f.options.includes(String(x))) return out({ ok: false, erro: `Opção inválida em "${f.label}".` }); json[f.key] = String(x); }
      else if (f.type === "NUM") { const n = +String(x).replace(",", "."); if (!isFinite(n) || n < 0) return out({ ok: false, erro: `Valor inválido em "${f.label}".` }); json[f.key] = n; }
      else json[f.key] = String(x).trim().slice(0, 200);
    }
    if (!Object.keys(json).length) return out({ ok: true, vazio: true });
    const atual = v.extra_field_values && typeof v.extra_field_values === "object" ? v.extra_field_values : {};
    await sr("POST", "/v1/routes/visits/multiple/extra-field-values", { json: JSON.stringify({ ...atual, ...json }), visits: [+v.id] });
    await rpc("srv_int_log", { p_mot: me.id, p_acao: "sr_formulario", p_ok: true, p_det: JSON.stringify({ visita: v.id, campos: Object.keys(json) }) });
    return out({ ok: true });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message || "Erro inesperado." });
  }
});
