// Minha Rota · Central de Operações dentro do Portal Logística (Fase 1)
// Worker "minharota-central": sem endereço público, chamado só pelo portal (Service Binding "CENTRAL", caminho /central).
//
// O que faz:
//   * Serve a Central (central.html e os arquivos dela) já no "modo portal".
//   * Confere a identidade assinada do portal (cabeçalho x-portal-identidade, HMAC com PORTAL_ASSINATURA, 60 s)
//     e a permissão "central-operacoes" do perfil.
//   * Cria a sessão da equipe no Supabase pelo e-mail do portal (função srv_sessao_portal, chave de SERVIÇO)
//     e guarda o token só aqui no servidor (KV SESSOES). O navegador nunca recebe token nem chave.
//   * Repassa ao Supabase só as funções da lista abaixo, trocando o token pelo da pessoa.
//
// Dados continuam no Supabase (produção). Nada é copiado para o Cloudflare.

const VERSAO = "mrc-4";

// Funções do banco que a Central usa (lista tirada do central.html). eq_login, eq_trocar_pin e eq_sair ficam de fora:
// o login é o do portal e a saída passa por /api/sair. eq_push_* ficam de fora: no portal a Central não usa avisos do navegador.
const RPC_OK = new Set([
  "eq_aviso_enviar", "eq_base_salvar", "eq_bases", "eq_cadastros", "eq_canal", "eq_canal_enviar", "eq_canal_lista", "eq_chats",
  "eq_check", "eq_duracoes", "eq_evolucoes", "eq_janela_hist", "eq_janela_salvar", "eq_janelas", "eq_loc_pacientes", "eq_loc_recusar",
  "eq_locs", "eq_manut_lista", "eq_manut_prio", "eq_mot_lista", "eq_mot_ocorrencias", "eq_pedagios", "eq_publicar_rota", "eq_responder",
  "eq_rotas_dia", "eq_sol_historico", "eq_sol_pedir_resp", "eq_sol_resp", "eq_sol_resp_confirmar", "eq_solicitacoes", "eq_sr_zona_tipo",
  "eq_sr_zonas", "eq_sr_zonas_de", "eq_ticket_saldos", "eq_ver_como", "eq_ver_motorista",
  // Gravações da Central chamadas pelos atalhos cadRpc/motRpc (incluídas em 29/12/2026: estavam de fora e davam 403)
  "eq_cad_ativo", "eq_cad_pin", "eq_cad_salvar", "eq_chat_enviar", "eq_manut_prio_salvar", "eq_manut_salvar", "eq_mot_pin",
  "eq_mot_salvar", "eq_mot_terc", "eq_mot_visto", "eq_ocor_visto", "eq_pedagio_reembolso", "eq_ticket_importar", "eq_turno_liberar",
  "eq_turno_liberar_todos",
]);
// Funções de servidor (Edge Functions) que a Central chama.
const FN_OK = new Set(["frota-ao-vivo", "gps-qr", "janela-nomes", "localizacoes", "planejar", "push-chat", "push-rota", "rota-editar", "simpliroute", "visita-endereco"]);
// Arquivos servidos (todo o resto responde 404).
const ARQUIVOS = new Set(["/operacoes.js", "/operacoes.css", "/aparencia-menu.css", "/apple-touch-icon_1.png", "/portal-central.css", "/portal-central.js"]);
// Telas da Central com endereço próprio no portal (/central/roteador...): todas servem o mesmo central.html.
const TELAS = new Set(["operacoes", "roteador", "localizacoes", "ao-vivo", "plantoes", "manutencao", "ticket-log", "canal", "conversas", "cadastros", "acesso-motoristas"].map(s => "/" + s));

const CORPO_MAX = 6 * 1024 * 1024;     // limite de envio por chamada (planilhas, fotos de protocolo)
const SESSAO_TTL = 12 * 3600;          // no máximo 12 h no KV; a validade real é a do Supabase (conferida com eq_check)

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://unpkg.com",
  "connect-src 'self' https://router.project-osrm.org https://nominatim.openstreetmap.org https://photon.komoot.io",
  "worker-src 'none'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");
const SEG = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow", "Strict-Transport-Security": "max-age=31536000",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...SEG, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const texto = (t, status) => new Response(t, { status, headers: { ...SEG, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

// ---------- identidade enviada pelo Portal Logística ----------
// Mesmo formato do Bate-Rota e do Dashboard de Visitas: corpo.assinatura (HMAC-SHA256, PORTAL_ASSINATURA), válido por 60 s.
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
export async function identidade(req, env) {
  try {
    const seg = String(env.PORTAL_ASSINATURA || "");
    const h = req.headers.get("x-portal-identidade");
    if (!h || seg.length < 32) return null;
    const [corpo, assin] = h.split(".");
    if (!corpo || !assin) return null;
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(seg), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("HMAC", k, b64u(assin), new TextEncoder().encode(corpo)))) return null;
    const p = JSON.parse(new TextDecoder().decode(b64u(corpo)));
    const agora = Date.now();
    if (!p || typeof p.exp !== "number" || p.exp < agora || p.exp > agora + 120000 || !p.email) return null;
    const acessos = (Array.isArray(p.acessos) ? p.acessos : []).map(String).filter(x => /^[a-z0-9-]{1,40}$/.test(x));
    return { id: String(p.id ?? ""), email: String(p.email).toLowerCase(), nome: String(p.nome || "").slice(0, 80), acessos, sessao: Number(p.sessao) || 0 };
  } catch (e) {
    console.error("portal_auth_error", e && e.name);
    return null;
  }
}
const pode = u => u.acessos.includes("central-operacoes");

// ---------- Supabase ----------
function cabecalhosSb(chave) {
  const h = { apikey: chave, "Content-Type": "application/json" };
  if (chave.startsWith("eyJ")) h.Authorization = `Bearer ${chave}`;   // chaves antigas (JWT) também vão no Authorization
  return h;
}
async function sbRpc(env, fn, args, chave = env.SUPABASE_ANON) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: cabecalhosSb(chave), body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`supabase ${fn} ${r.status}`);
  return r.json();
}
// Uma sessão por login do portal (dois navegadores da mesma pessoa não derrubam um ao outro).
const chaveKv = u => `sessao:${u.email}:${u.sessao}`;

// Sessão da equipe para a pessoa do portal: reaproveita a guardada (se ainda vale no Supabase e é do mesmo login do portal)
// ou cria uma nova com srv_sessao_portal. Devolve { token, nome, perfil } ou { erro }.
async function sessaoEquipe(env, u, renovar = false) {
  const k = chaveKv(u);
  const g = await env.SESSOES.get(k, "json");
  if (g && g.token && !renovar) {
    try {
      const c = await sbRpc(env, "eq_check", { p_token: g.token });
      if (c && c.ok) return { token: g.token, nome: c.nome || g.nome, perfil: c.perfil || g.perfil };
    } catch (e) { console.warn("eq_check", e.message); }
  }
  if (g && g.token) await encerrar(env, g.token);
  if (!env.SUPABASE_SERVICO) return { erro: "configuracao" };
  const r = await sbRpc(env, "srv_sessao_portal", { p_email: u.email }, env.SUPABASE_SERVICO);
  if (!r || !r.ok || !/^[a-f0-9]{32,}$/.test(String(r.token || ""))) return { erro: (r && r.erro) || "falha" };
  await env.SESSOES.put(k, JSON.stringify({ token: r.token, nome: r.nome || "", perfil: r.perfil || "" }), { expirationTtl: SESSAO_TTL });
  return { token: r.token, nome: r.nome || "", perfil: r.perfil || "" };
}
async function encerrar(env, token) {
  try { await sbRpc(env, "eq_sair", { p_token: token }); } catch (e) { /* sessão já encerrada */ }
}
async function tokenGuardado(env, u) {
  const g = await env.SESSOES.get(chaveKv(u), "json");
  return g && g.token ? g.token : null;
}

// Lê o corpo JSON (objeto) com limite de tamanho.
async function corpoJson(req) {
  const n = +req.headers.get("content-length") || 0;
  if (n > CORPO_MAX) return null;
  const t = await req.text();
  if (t.length > CORPO_MAX) return null;
  try { const o = t ? JSON.parse(t) : {}; return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch (e) { return null; }
}

// ---------- página ----------
// Endereços relativos viram absolutos ("/operacoes.js"): o portal acrescenta o /central na frente.
const absoluto = v => (v && !/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(v) ? "/" + v.replace(/^\.\//, "") : v);
function pagina(resp) {
  const h = new Headers(resp.headers);
  for (const [k, v] of Object.entries(SEG)) h.set(k, v);
  h.set("Content-Security-Policy", CSP);
  h.set("Cache-Control", "no-store, private");
  h.set("Content-Type", "text/html; charset=utf-8");
  const attr = nome => ({ element(e) { const v = e.getAttribute(nome); const n = absoluto(v); if (n !== v) e.setAttribute(nome, n); } });
  return new HTMLRewriter()
    .on('link[rel="manifest"], link[rel="apple-touch-icon"]', { element(e) { e.remove(); } })
    .on("link[href]", attr("href"))
    .on("script[src], img[src]", attr("src"))
    // Mapas: o OpenStreetMap recusa as imagens do mapa sem o endereço do site (Referer). O portal manda "same-origin" (nada para fora);
    // aqui a página volta ao padrão dos navegadores: para fora vai só a origem (https://logistica.solarcuidados.log.br/), nunca o caminho.
    .on("head", { element(e) { e.prepend(`<meta name="referrer" content="strict-origin-when-cross-origin"><script>window.MR_PORTAL=true;</script>`, { html: true }); e.append(`<link rel="stylesheet" href="/portal-central.css">`, { html: true }); } })
    .on("body", { element(e) { e.append(`<script src="/portal-central.js"></script>`, { html: true }); } })
    .on("title", { element(e) { e.setInnerContent("Central Minha Rota · Portal Logística"); } })   // nome no portal (30/12/2026)
    .transform(new Response(resp.body, { status: 200, headers: h }));
}

export default {
  async fetch(req, env) {
    try { return await rotear(req, env); }
    catch (e) {
      console.error("erro", e?.message || e);
      return json({ ok: false, erro: "Falha no servidor da Central. Tente de novo." }, 502);
    }
  },
};

async function rotear(req, env) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/{2,}/g, "/");
  const metodo = req.method;

  const u = await identidade(req, env);
  if (!u) return texto("Acesso só pelo Portal Logística.", 401);
  if (!pode(u)) return texto("Seu perfil não tem acesso à Central Minha Rota.", 403);

  if (metodo === "GET" || metodo === "HEAD") {
    if (p === "/" || p === "/central.html" || TELAS.has(p.replace(/\/+$/, ""))) {
      const r = await env.ASSETS.fetch(new Request(new URL("/central.html", url), { method: "GET" }));
      if (!r.ok) return texto("Central indisponível.", 503);
      return pagina(r);
    }
    if (ARQUIVOS.has(p)) {
      const r = await env.ASSETS.fetch(new Request(new URL(p, url), { method: "GET" }));
      const h = new Headers(r.headers);
      for (const [k, v] of Object.entries(SEG)) h.set(k, v);
      h.set("Cache-Control", "private, max-age=300");
      return new Response(r.body, { status: r.status, headers: h });
    }
    if (p === "/api/sessao") {
      const s = await sessaoEquipe(env, u, url.searchParams.get("renovar") === "1");
      if (s.erro) {
        console.log(JSON.stringify({ ev: "sessao_recusada", uid: u.id, erro: s.erro }));
        return json({ ok: false, erro: s.erro });
      }
      console.log(JSON.stringify({ ev: "sessao", uid: u.id, perfil: s.perfil }));
      return json({ ok: true, nome: s.nome, perfil: s.perfil, versao: VERSAO });
    }
    return texto("Não encontrado.", 404);
  }

  if (metodo !== "POST") return texto("Método não permitido.", 405);

  if (p === "/api/sair") {
    const g = await env.SESSOES.get(chaveKv(u), "json");
    if (g && g.token) await encerrar(env, g.token);
    await env.SESSOES.delete(chaveKv(u));
    return json({ ok: true });
  }

  let m = p.match(/^\/sb\/rest\/v1\/rpc\/([a-z0-9_]{1,60})$/), tipo = "rpc";
  if (!m) { m = p.match(/^\/sb\/functions\/v1\/([a-z0-9-]{1,60})$/); tipo = "fn"; }
  if (!m) return texto("Não encontrado.", 404);
  const nome = m[1];
  if (tipo === "rpc" ? !RPC_OK.has(nome) : !FN_OK.has(nome)) {
    console.warn(JSON.stringify({ ev: "bloqueada", uid: u.id, tipo, nome }));
    return json({ ok: false, erro: "Função não permitida pela Central no portal." }, 403);
  }
  const corpo = await corpoJson(req);
  if (!corpo) return json({ ok: false, erro: "Pedido inválido." }, 400);
  const token = await tokenGuardado(env, u);
  if (!token) return json({ ok: false, erro: "sessao" });   // a Central recarrega e cria a sessão de novo
  if (tipo === "rpc") corpo.p_token = token; else corpo.token = token;

  const destino = tipo === "rpc" ? `${env.SUPABASE_URL}/rest/v1/rpc/${nome}` : `${env.SUPABASE_URL}/functions/v1/${nome}`;
  const r = await fetch(destino, { method: "POST", headers: cabecalhosSb(env.SUPABASE_ANON), body: JSON.stringify(corpo) });
  const h = new Headers({ ...SEG, "Content-Type": r.headers.get("content-type") || "application/json", "Cache-Control": "no-store" });
  return new Response(r.body, { status: r.status, headers: h });
}
