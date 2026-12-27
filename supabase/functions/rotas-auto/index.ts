// Minha Rota · atualização automática das rotas já enviadas ao app do profissional.
// A cada 5 min (cron), lê o SimpliRoute de hoje e de amanhã e, para cada rota já enviada (origem simpliroute),
// monta a lista de pacientes do mesmo jeito que a Central. Se mudou (paciente entrou/saiu, ordem, horário, janela ou endereço),
// atualiza a rota no app, zera "vista/confirmada" e avisa o celular do profissional.
// Só atualiza quando o médico da rota no SimpliRoute é o mesmo da rota enviada; se o médico mudou, fica para a Central reenviar.
// Mudança só de horário previsto: atualiza sem avisar.
// Resposta só com contagens (nada de nome de paciente).
import webpush from "npm:web-push@3.6.7";
const SR = "https://api.simpliroute.com";
const out = (b: unknown) => new Response(JSON.stringify(b), { headers: { "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) return null;
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function sr(path: string, tk: string) {
  const r = await fetch(SR + path, { headers: { Authorization: "Token " + tk, "Content-Type": "application/json" } });
  if (!r.ok) throw new Error("SimpliRoute respondeu " + r.status);
  return r.json();
}
const hm = (t: unknown) => { const m = String(t ?? "").match(/(\d{2}):(\d{2})/); return m ? m[1] + ":" + m[2] : ""; };
const LIXO = /\b(apt|apto|ap|bloco|bl|casa|lt|lote|fundos|interfone|entrada|condom|sala|loja|cobertura|port[aã]o|qd|quadra|rua|avenida|av|estrada|travessa)\b/i;
const bairro = (a: string) => {
  const p = String(a || "").split(" - ").map((s) => s.replace(/^[-\s]+|[-\s]+$/g, "")).filter(Boolean);
  for (let i = p.length - 1; i > 0; i--) { if (/^[A-Z]{2}\b/.test(p[i])) { const b = p[i - 1].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; } }
  for (let i = 1; i < p.length; i++) { const b = p[i].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  return "";
};
const semCod = (s: string) => String(s || "").replace(/^\s*\d+\s*\|\s*/, "").trim();
const semAc = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const rotulo = (b: string, m: string | null) => {
  if (!m || semAc(m) === "rio de janeiro") return b || "";
  const bb = String(b || "").split(" · ")[0].trim();
  return !bb || semAc(bb) === semAc(m) ? m : bb + " · " + m;
};
const arr = (x: any) => (Array.isArray(x) ? x : x?.results || []);
// mesmas regras da Central para casar nomes e montar a chave da rota
const nrm = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
const STOPW = new Set(["da", "de", "do", "das", "dos", "e"]);
const toks = (s: string) => nrm(s).split(" ").filter((w) => w && !STOPW.has(w));
function casa(a: string, b: string) {
  const x = toks(a), y = toks(b); if (!x.length || !y.length) return false; if (x.join(" ") === y.join(" ")) return true;
  if (x[0] !== y[0] || x[x.length - 1] !== y[y.length - 1]) return false;
  const [c, l] = x.length < y.length ? [x, y] : [y, x]; return c.every((w) => l.includes(w));
}
const iniciais = (n: string) => String(n || "").split(/\s+/).filter((w) => w && !/^(da|de|do|das|dos|e)$/i.test(w)).map((w) => w[0].toUpperCase() + ".").join(" ");
const ehIniciais = (n: string) => /^([A-ZÀ-Ý]\.\s?)+$/.test(String(n || "").trim());
const chave = (r: any) => r.veiculo + (r.compartilhada && r.compartilhada.length ? " · " + (r.skill || "?").split(" ")[0] : "");
const sig = (p: any[]) => JSON.stringify((p || []).map((x) => [x.ordem, nrm(x.nome), x.hora || "", x.janela || "", x.lat ?? null, x.lng ?? null]));

async function rotasDoDia(data: string, tk: string) {
  const [veics, skills] = await Promise.all([sr(`/v1/plans/${data}/vehicles/`, tk).catch(() => []), sr("/v1/routes/skills/", tk).catch(() => [])]);
  let visitas: any[] = [], next: string | null = `/v1/routes/visits/paginated/?planned_date=${data}&page_size=500`;
  for (let i = 0; next && i < 20; i++) {
    const p: any = await sr(/^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next, tk);
    visitas = visitas.concat(p.results || []); next = p.next;
  }
  const skN = new Map<number, string>(); arr(skills).forEach((s: any) => skN.set(s.id, semCod(s.skill)));
  const rMeta = new Map<string, any>();
  arr(veics).forEach((v: any) => (v.routes || []).forEach((r: any) => rMeta.set(String(r.id), { veiculo: v.name || "", motorista: v.driver?.name || "" })));
  const ref = (v: any) => String(v.reference ?? "").trim();
  const medRefs = new Set(visitas.filter((v) => String(v.visit_type || "") === "med_visit" && ref(v)).map(ref));
  const ehMed = (v: any) => { const t = String(v.visit_type || ""); return t === "med_visit" || (!t && ref(v) !== "" && medRefs.has(ref(v))); };
  const porRota = new Map<string, any[]>();
  for (const v of visitas.filter(ehMed)) {
    if (!v.route) continue;
    const sk = [...(v.skills_required || []), ...(v.skills_optional || [])].map((i: number) => skN.get(i)).filter(Boolean) as string[];
    const rid = String(v.route); if (!porRota.has(rid)) porRota.set(rid, []); porRota.get(rid)!.push({ v, sk });
  }
  const rotas: any[] = [];
  for (const [rid, lst] of porRota) {
    const m = rMeta.get(rid) || {};
    const pros = [...new Set(lst.flatMap((x) => x.sk))];
    const grupos = new Map<string, any[]>();
    for (const x of lst) { const p = x.sk[0] || (pros.length === 1 ? pros[0] : ""); if (!grupos.has(p)) grupos.set(p, []); grupos.get(p)!.push(x.v); }
    for (const [pro, vs] of grupos) {
      vs.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.estimated_time_arrival).localeCompare(String(b.estimated_time_arrival)));
      rotas.push({
        route_id: rid, veiculo: m.veiculo || "", motorista: m.motorista || "", skill: pro,
        compartilhada: grupos.size > 1 ? [...grupos.keys()].filter((k) => k && k !== pro) : [],
        visitas: vs.map((v, i) => ({
          ordem: i + 1, nome: String(v.title || v.contact_name || "").trim(), endereco: v.address || "", bairro: bairro(v.address),
          hora: hm(v.estimated_time_arrival), janela: [hm(v.window_start), hm(v.window_end)].filter(Boolean).join("–"),
          lat: v.latitude ? +v.latitude : null, lng: v.longitude ? +v.longitude : null,
        })),
      });
    }
  }
  const pts: any[] = []; rotas.forEach((r) => r.visitas.forEach((v: any) => pts.push([v.lat, v.lng])));
  const mun = pts.length ? await rpc("srv_municipios", { p_pts: pts }).catch(() => null) : null;
  if (Array.isArray(mun)) { let i = 0; rotas.forEach((r) => r.visitas.forEach((v: any) => { const m = mun[i++]; if (m) v.bairro = rotulo(v.bairro, m); })); }
  return rotas;
}

// mesmo formato que a Central grava (pacOf)
const pacOf = (r: any, ini: boolean) => r.visitas.map((v: any) => ({
  ordem: v.ordem, nome: ini ? iniciais(v.nome) : v.nome, bairro: v.bairro || "", hora: v.hora && v.hora !== "00:00" ? v.hora : "",
  janela: v.janela && v.janela !== "00:00–23:59" ? v.janela : "", endereco: v.endereco || "", lat: v.lat, lng: v.lng,
}));
function resumo(a: any[], b: any[]) {
  const na = a.map((x) => nrm(x.nome)), nb = b.map((x) => nrm(x.nome));
  const ent = nb.filter((n) => !na.includes(n)).length, sai = na.filter((n) => !nb.includes(n)).length;
  const fic = nb.filter((n) => na.includes(n));
  const ordem = fic.join("|") !== na.filter((n) => nb.includes(n)).join("|");
  const hora = b.some((x) => { const y = a.find((z) => nrm(z.nome) === nrm(x.nome)); return y && (y.hora || "") !== (x.hora || ""); });
  const jan = b.some((x) => { const y = a.find((z) => nrm(z.nome) === nrm(x.nome)); return y && (y.janela || "") !== (x.janela || ""); });
  const loc = b.some((x) => { const y = a.find((z) => nrm(z.nome) === nrm(x.nome)); return y && (y.lat !== x.lat || y.lng !== x.lng); });
  const p: string[] = [];
  if (ent) p.push(`+${ent} paciente${ent > 1 ? "s" : ""}`);
  if (sai) p.push(`-${sai} paciente${sai > 1 ? "s" : ""}`);
  if (ordem) p.push("ordem alterada");
  if (hora) p.push("horários");
  if (jan) p.push("janelas");
  if (loc) p.push("endereço/localização");
  return p.join(", ") || "atualização";
}
const dm = (d: string) => d.slice(8, 10) + "/" + d.slice(5, 7);
async function avisa(id: number, res: string) {
  const d = await rpc("srv_push_dados", { p_rota: id });
  const subs = d?.subs || []; if (!d?.rota || !subs.length) return 0;
  webpush.setVapidDetails("mailto:logistica@solarcuidados.com.br", d.pub, d.priv);
  const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
  const qd = d.rota.data === hoje ? "de hoje" : "de " + dm(d.rota.data);
  const payload = JSON.stringify({ title: "Sua rota foi atualizada", body: `A rota ${qd} mudou (${res}): ${d.rota.n} ${d.rota.n === 1 ? "paciente" : "pacientes"}. Toque para ver.`, tag: "rota-" + d.rota.id, url: "/" });
  const ok: string[] = [], mortos: string[] = [], err: string[] = [];
  await Promise.all(subs.map(async (s: any) => {
    try { await webpush.sendNotification(s, payload, { TTL: 12 * 3600, urgency: "high" }); ok.push(s.endpoint); }
    catch (e) { const c = (e as any)?.statusCode; if (c === 404 || c === 410) mortos.push(s.endpoint); else err.push(s.endpoint); }
  }));
  await rpc("srv_push_resultado", { p_rota: id, p_ok: ok, p_mortos: mortos, p_err: err });
  return ok.length;
}

Deno.serve(async (req: Request) => {
  try {
    const b = await req.json().catch(() => ({}));
    const simular = b.acao === "simular";
    const tk = await rpc("sr_token_servico", {});
    if (!tk) return out({ ok: false, erro: "sem token do SimpliRoute" });
    const hoje = new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const amanha = new Date(Date.now() + 864e5).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
    const res: any[] = [];
    for (const data of [hoje, amanha]) {
      const env = (await rpc("srv_rotas_enviadas", { p_data: data })) || [];
      if (!env.length) continue;
      const rotas = await rotasDoDia(data, tk);
      const porK = new Map<string, any>(); rotas.forEach((r) => porK.set(chave(r), r));
      for (const e of env) {
        const r = porK.get(e.placa);
        if (!r) { res.push({ data, placa: e.placa, st: "fora_do_simpliroute" }); continue; }
        if (r.skill && e.profissional && !casa(r.skill, e.profissional)) { res.push({ data, placa: e.placa, st: "medico_mudou" }); continue; }
        const ini = (e.pacientes || []).length > 0 && (e.pacientes || []).every((x: any) => ehIniciais(x.nome));
        const novo = pacOf(r, ini);
        if (!novo.length) continue;
        const cmpV = e.pacientes || [], cmpN = novo;
        if (sig(cmpV) === sig(cmpN)) continue;
        const rs = resumo(cmpV, cmpN);
        // só horário previsto mudou (o SimpliRoute recalcula ao longo do dia): atualiza em silêncio, sem avisar nem zerar "vista"
        const sil = rs === "horários";
        if (simular) { res.push({ data, placa: e.placa, st: sil ? "so_horarios" : "mudou", resumo: rs }); continue; }
        const u = await rpc("srv_rota_auto", { p_id: e.id, p_pacientes: novo, p_motorista: r.motorista || "", p_resumo: rs, p_silencioso: sil });
        const av = u?.ok && !sil ? await avisa(e.id, rs).catch(() => 0) : 0;
        res.push({ data, placa: e.placa, st: !u?.ok ? "falhou" : sil ? "horarios" : "atualizada", resumo: rs, avisos: av });
      }
    }
    return out({ ok: true, simular, itens: res });
  } catch (e) {
    return out({ ok: false, erro: (e as Error).message });
  }
});
