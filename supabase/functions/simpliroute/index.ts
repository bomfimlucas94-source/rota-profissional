// Central da logística → rotas dos profissionais de saúde de um dia no SimpliRoute.
// Usa o mesmo token do SimpliRoute já guardado no Vault (simpliroute_token); ele nunca vai para o navegador.
// Visita médica = visit_type "med_visit" OU cópia sem tipo de uma visita médica (mesma referência).
// Ao roteirizar, o SimpliRoute às vezes cria cópias das visitas sem o tipo e deixa as originais fora de rota.
const SR = "https://api.simpliroute.com";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

async function rpc(fn: string, args: unknown, key: string) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
  return r.ok ? r.json() : null;
}
async function sr(path: string, tk: string) {
  const r = await fetch(SR + path, { headers: { Authorization: "Token " + tk, "Content-Type": "application/json" } });
  if (!r.ok) throw Object.assign(new Error("SimpliRoute respondeu " + r.status), { status: r.status });
  return r.json();
}
const hm = (t: unknown) => {
  const m = String(t ?? "").match(/(\d{2}):(\d{2})/);
  return m ? m[1] + ":" + m[2] : "";
};
const LIXO = /\b(apt|apto|ap|bloco|bl|casa|lt|lote|fundos|interfone|entrada|condom|sala|loja|cobertura|port[aã]o|qd|quadra|rua|avenida|av|estrada|travessa)\b/i;
const bairro = (a: string) => {
  const p = String(a || "").split(" - ").map((s) => s.replace(/^[-\s]+|[-\s]+$/g, "")).filter(Boolean);
  for (let i = p.length - 1; i > 0; i--) {
    if (/^[A-Z]{2}\b/.test(p[i])) { const b = p[i - 1].split(",")[0].trim(); if (b && !LIXO.test(b) && !/\d/.test(b)) return b; }
  }
  for (let i = 1; i < p.length; i++) {
    const b = p[i].split(",")[0].trim();
    if (b && !LIXO.test(b) && !/\d/.test(b)) return b;
  }
  return "";
};
const semCod = (s: string) => String(s || "").replace(/^\s*\d+\s*\|\s*/, "").trim();
const semAc = (s: string) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
// "Bairro · Município" fora da capital (o município vem da coordenada, não do texto do endereço)
const rotulo = (b: string, m: string | null) => {
  if (!m || semAc(m) === "rio de janeiro") return b || "";
  const bb = String(b || "").split(" · ")[0].trim();
  return !bb || semAc(bb) === semAc(m) ? m : bb + " · " + m;
};
const arr = (x: any) => (Array.isArray(x) ? x : x?.results || []);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { token, data } = await req.json().catch(() => ({}));
    if (!token || !/^\d{4}-\d{2}-\d{2}$/.test(String(data || ""))) return out({ ok: false, erro: "Pedido inválido." }, 400);
    const ck = await rpc("eq_check", { p_token: token }, ANON);
    if (!ck?.ok) return out({ ok: false, erro: "sessao" });
    if (ck.perfil && ck.perfil !== "logistica") return out({ ok: false, erro: "Acesso restrito à logística." }, 403);
    const tk = await rpc("sr_token_servico", {}, SRV);
    if (!tk) return out({ ok: false, erro: "Token do SimpliRoute não encontrado no Supabase." });

    const [veics, skills] = await Promise.all([
      sr(`/v1/plans/${data}/vehicles/`, tk).catch(() => []),
      sr("/v1/routes/skills/", tk).catch(() => []),
    ]);
    let visitas: any[] = [];
    let next: string | null = `/v1/routes/visits/paginated/?planned_date=${data}&page_size=500`;
    for (let i = 0; next && i < 20; i++) {
      const p: any = await sr(/^https?:/.test(next) ? (() => { const u = new URL(next!); return u.pathname + u.search; })() : next, tk);
      visitas = visitas.concat(p.results || []);
      next = p.next;
    }

    const skN = new Map<number, string>();
    arr(skills).forEach((s: any) => skN.set(s.id, semCod(s.skill)));
    const rMeta = new Map<string, any>();
    arr(veics).forEach((v: any) =>
      (v.routes || []).forEach((r: any) => rMeta.set(String(r.id), { veiculo: v.name || "", motorista: v.driver?.name || "" })),
    );

    // visitas médicas (a skill é o nome do médico): med_visit, ou cópia sem tipo com a mesma referência de uma med_visit
    const ref = (v: any) => String(v.reference ?? "").trim();
    const medRefs = new Set(visitas.filter((v) => String(v.visit_type || "") === "med_visit" && ref(v)).map(ref));
    const ehMed = (v: any) => { const t = String(v.visit_type || ""); return t === "med_visit" || (!t && ref(v) !== "" && medRefs.has(ref(v))); };
    const meds = visitas.filter(ehMed);
    // referências que já estão em alguma rota: a cópia fora de rota da mesma visita não conta como "sem rota"
    const refsRoteadas = new Set(meds.filter((v) => v.route && ref(v)).map(ref));
    const porRota = new Map<string, any[]>();
    let semRota = 0;
    const vistasSem = new Set<string>();
    for (const v of meds) {
      const sk = [...(v.skills_required || []), ...(v.skills_optional || [])].map((i: number) => skN.get(i)).filter(Boolean) as string[];
      if (!v.route) {
        const k = ref(v) || "id:" + v.id;
        if (!refsRoteadas.has(ref(v)) && !vistasSem.has(k)) { vistasSem.add(k); semRota++; }
        continue;
      }
      const rid = String(v.route);
      if (!porRota.has(rid)) porRota.set(rid, []);
      porRota.get(rid)!.push({ v, sk });
    }

    const rotas: any[] = [];
    for (const [rid, lst] of porRota) {
      const m = rMeta.get(rid) || {};
      const pros = [...new Set(lst.flatMap((x) => x.sk))];
      const grupos = new Map<string, any[]>();
      for (const x of lst) {
        const p = x.sk[0] || (pros.length === 1 ? pros[0] : "");
        if (!grupos.has(p)) grupos.set(p, []);
        grupos.get(p)!.push(x.v);
      }
      for (const [pro, vs] of grupos) {
        vs.sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.estimated_time_arrival).localeCompare(String(b.estimated_time_arrival)));
        rotas.push({
          route_id: rid, veiculo: m.veiculo || "", motorista: m.motorista || "", skill: pro,
          compartilhada: grupos.size > 1 ? [...grupos.keys()].filter((k) => k && k !== pro) : [],
          tipos: [...new Set(vs.map((v) => v.visit_type || "med_visit").filter(Boolean))],
          visitas: vs.map((v, i) => ({
            ordem: i + 1, nome: String(v.title || v.contact_name || "").trim(), endereco: v.address || "", bairro: bairro(v.address),
            hora: hm(v.estimated_time_arrival), janela: [hm(v.window_start), hm(v.window_end)].filter(Boolean).join("–"),
            lat: v.latitude ? +v.latitude : null, lng: v.longitude ? +v.longitude : null, status: v.status || "",
          })),
        });
      }
    }
    rotas.sort((a, b) => a.veiculo.localeCompare(b.veiculo, "pt-BR", { numeric: true }) || a.skill.localeCompare(b.skill));
    // município de cada visita pelas coordenadas (o endereço do SimpliRoute às vezes traz "Rio de Janeiro" errado)
    const pts: any[] = [];
    rotas.forEach((r) => r.visitas.forEach((v: any) => pts.push([v.lat, v.lng])));
    const mun = pts.length ? await rpc("srv_municipios", { p_pts: pts }, SRV).catch(() => null) : null;
    if (Array.isArray(mun)) { let i = 0; rotas.forEach((r) => r.visitas.forEach((v: any) => { const m = mun[i++]; if (m) { v.municipio = m; v.bairro = rotulo(v.bairro, m); } })); }
    return out({ ok: true, data, rotas, sem_rota: semRota });
  } catch (e) {
    const st = (e as any).status;
    return out({ ok: false, erro: st === 401 || st === 403 ? "O SimpliRoute recusou o token cadastrado." : "Não foi possível ler o SimpliRoute agora (" + (e as Error).message + ")." });
  }
});
