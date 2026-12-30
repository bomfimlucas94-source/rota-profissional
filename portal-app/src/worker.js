// Minha Rota · apps do profissional e do motorista dentro do Portal Logística (Fase 2)
// Worker "minharota-app": sem endereço público, chamado só pelo portal (Service Binding "MINHAROTA", caminho /minharota).
//
// O que faz:
//   * Serve o app do profissional (index.html) e o do motorista (motorista.html) já no "modo portal", em tela cheia,
//     com o próprio manifest e service worker (instala como app em logistica.solarcuidados.log.br/minharota).
//   * Confere a identidade assinada do portal (x-portal-identidade, HMAC com PORTAL_ASSINATURA, 60 s) e a página "minha-rota".
//   * 1º acesso: liga a conta do portal ao cadastro do app (celular + PIN de hoje, uma vez) — srv_app_vincular.
//   * Abre a sessão do app pela conta do portal (srv_app_sessao, chave de SERVIÇO) e guarda o token só aqui (KV SESSOES).
//     O navegador nunca recebe token nem chave. Sessão: até 14 h, nunca além da sessão do portal; motorista até as 22h.
//   * Repassa ao Supabase só as funções do app da pessoa (lista abaixo), trocando o token pelo dela.
//   * /interno/*: lista e desfaz ligações para a Área do Administrador do portal (identidade com adm: true, só o portal envia).
//
// Dados continuam no Supabase (produção). Nada é copiado para o Cloudflare.

const VERSAO = "mra-2";

// Funções que cada app usa (listas tiradas do index.html e do motorista.html). Ficam de fora: app_login, app_trocar_pin,
// app_sair, mot_trocar_pin, mot_sair (login e saída são os do portal) e qualquer srv_* ou eq_*.
const PERMITIDAS = {
  profissional: {
    rpc: new Set(["app_canal", "app_canal_enviar", "app_chat", "app_chat_enviar", "app_chat_resumo", "app_confirmar", "app_evolucoes_pendentes",
      "app_justificar", "app_minhas_rotas", "app_pedir", "app_push_erro", "app_push_salvar", "app_respostas_salvar"]),
    fn: new Set(["motorista-posicao"]),
    pagina: "/index.html",
  },
  motorista: {
    rpc: new Set(["mot_canal", "mot_canal_enviar", "mot_chat", "mot_chat_enviar", "mot_folga", "mot_folga_cancelar", "mot_folga_pedir", "mot_gps",
      "mot_gps_recente", "mot_inspecao_local", "mot_locs", "mot_ocorrencias", "mot_push_salvar", "mot_respostas_salvar", "mot_ticket"]),
    fn: new Set(["motorista", "checkout-form", "mot-ocorrencia", "push-chat"]),
    pagina: "/motorista.html",
  },
};
const PAGINA_OK = "minha-rota";
const BASE = "/minharota/";              // endereço dos apps no portal
const CORPO_MAX = 8 * 1024 * 1024;       // fotos de ocorrência vão no corpo (base64)
const TENTATIVAS = 8;                    // vínculos errados por conta do portal a cada 15 min (o banco ainda bloqueia o cadastro após 5)

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://unpkg.com https://sizbevhqreaccxrlimup.supabase.co",
  "connect-src 'self'",
  "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");
const SEG = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex, nofollow", "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "geolocation=(self), camera=(self), microphone=()",
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...SEG, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
const texto = (t, status) => new Response(t, { status, headers: { ...SEG, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const log = o => console.log(JSON.stringify(o));

// ---------- identidade enviada pelo Portal Logística ----------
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
    if (!p || typeof p.exp !== "number" || p.exp < agora || p.exp > agora + 120000) return null;
    const id = Number(p.id);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    const acessos = (Array.isArray(p.acessos) ? p.acessos : []).map(String).filter(x => /^[a-z0-9-]{1,40}$/.test(x));
    return { id, nome: String(p.nome || "").slice(0, 80), acessos, sessao: Number(p.sessao) || 0, inicio: Number(p.inicio) || 0, adm: p.adm === true };
  } catch (e) {
    console.error("portal_auth_error", e && e.name);
    return null;
  }
}

// ---------- Supabase ----------
function cabecalhosSb(chave) {
  const h = { apikey: chave, "Content-Type": "application/json" };
  if (chave.startsWith("eyJ")) h.Authorization = `Bearer ${chave}`;
  return h;
}
async function sbRpc(env, fn, args, chave = env.SUPABASE_ANON) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: cabecalhosSb(chave), body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`supabase ${fn} ${r.status}`);
  return r.json();
}
// Uma sessão do app por login do portal.
const chaveKv = u => `app:${u.id}:${u.sessao}`;
const iso = ms => new Date(ms).toISOString();

// Sessão do app para a pessoa do portal: a guardada ou uma nova (srv_app_sessao).
// Devolve { token, tipo, nome, especialidade } ou { erro: "sem_vinculo" | "derrubada" | "inativo" | "expirou" | ... }.
async function sessaoApp(env, u, renovar = false) {
  const k = chaveKv(u);
  const g = await env.SESSOES.get(k, "json");
  if (g && g.token && !renovar) return g;
  if (g && g.token) await encerrar(env, g);
  if (!env.SUPABASE_SERVICO) return { erro: "configuracao" };
  if (!u.sessao || u.sessao < Date.now() + 60000) return { erro: "expirou" };
  const r = await sbRpc(env, "srv_app_sessao", { p_portal: u.id, p_expira: iso(u.sessao), p_inicio: u.inicio ? iso(u.inicio) : null }, env.SUPABASE_SERVICO);
  if (!r || !r.ok || !/^[a-f0-9]{32,}$/.test(String(r.token || "")) || !PERMITIDAS[r.tipo]) {
    await env.SESSOES.delete(k);
    return { erro: (r && r.erro) || "falha" };
  }
  const s = { token: r.token, tipo: r.tipo, nome: r.nome || "", especialidade: r.especialidade || "" };
  const ttl = Math.max(60, Math.floor((Date.parse(r.expira) - Date.now()) / 1000) || 60);
  await env.SESSOES.put(k, JSON.stringify(s), { expirationTtl: Math.min(ttl, 14 * 3600) });
  return s;
}
async function encerrar(env, s) {
  try { await sbRpc(env, s.tipo === "motorista" ? "mot_sair" : "app_sair", { p_token: s.token }); } catch (e) { /* já encerrada */ }
}

async function corpoJson(req) {
  const n = +req.headers.get("content-length") || 0;
  if (n > CORPO_MAX) return null;
  const t = await req.text();
  if (t.length > CORPO_MAX) return null;
  try { const o = t ? JSON.parse(t) : {}; return o && typeof o === "object" && !Array.isArray(o) ? o : null; } catch (e) { return null; }
}

// ---------- página, manifest e service worker ----------
function pagina(resp) {
  const h = new Headers(resp.headers);
  for (const [k, v] of Object.entries(SEG)) h.set(k, v);
  h.set("Content-Security-Policy", CSP);
  h.set("Cache-Control", "no-store, private");
  h.set("Content-Type", "text/html; charset=utf-8");
  return new HTMLRewriter()
    // <base>: os endereços relativos dos apps (sw.js, motorista.html, manifest) passam a valer dentro de /minharota/.
    // Mapas: o OpenStreetMap recusa as imagens do mapa sem Referer; para fora vai só a origem do portal, nunca o caminho.
    .on("head", { element(e) { e.prepend(`<meta name="referrer" content="strict-origin-when-cross-origin"><base href="${BASE}"><script>window.MR_PORTAL=true;</script>`, { html: true }); } })
    .transform(new Response(resp.body, { status: 200, headers: h }));
}
const MANIFEST = JSON.stringify({
  name: "Minha Rota · Solar Cuidados", short_name: "Minha Rota",
  description: "Rota do dia para os profissionais e motoristas da Solar Cuidados (entrada pelo Portal Logística).",
  id: BASE, start_url: BASE, scope: BASE, display: "standalone", orientation: "portrait",
  background_color: "#5f0040", theme_color: "#5f0040", lang: "pt-BR",
  icons: [
    { src: "https://sizbevhqreaccxrlimup.supabase.co/storage/v1/object/public/app-icones/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "https://sizbevhqreaccxrlimup.supabase.co/storage/v1/object/public/app-icones/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "https://sizbevhqreaccxrlimup.supabase.co/storage/v1/object/public/app-icones/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
});

export default {
  async fetch(req, env) {
    try { return await rotear(req, env); }
    catch (e) {
      console.error("erro", e?.message || e);
      return json({ ok: false, erro: "Falha no servidor do Minha Rota. Tente de novo." }, 502);
    }
  },
};

async function rotear(req, env) {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/{2,}/g, "/");
  const metodo = req.method;

  const u = await identidade(req, env);
  if (!u) return texto("Acesso só pelo Portal Logística.", 401);
  if (p.startsWith("/interno/")) return interno(req, env, u, p);
  if (!u.acessos.includes(PAGINA_OK)) return texto("Seu perfil não tem acesso ao Minha Rota.", 403);

  if (metodo === "GET" || metodo === "HEAD") {
    if (p === "/" || p === "/index.html" || p === "/motorista.html") {
      const r = await env.ASSETS.fetch(new Request(new URL(p === "/" ? "/index.html" : p, url), { method: "GET" }));
      if (!r.ok) return texto("Minha Rota indisponível.", 503);
      return pagina(r);
    }
    if (p === "/manifest.webmanifest")
      return new Response(MANIFEST, { headers: { ...SEG, "Content-Type": "application/manifest+json", "Cache-Control": "private, max-age=3600" } });
    if (p === "/sw.js") {
      const r = await env.ASSETS.fetch(new Request(new URL("/sw.js", url), { method: "GET" }));
      return new Response(r.body, { status: r.status, headers: { ...SEG, "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": BASE } });
    }
    if (p === "/api/sessao") {
      const s = await sessaoApp(env, u, url.searchParams.get("renovar") === "1");
      if (s.erro) {
        log({ ev: "sessao_recusada", uid: u.id, erro: s.erro });
        return json({ ok: false, erro: s.erro, vincular: s.erro === "sem_vinculo" });
      }
      return json({ ok: true, tipo: s.tipo, nome: s.nome, especialidade: s.especialidade, versao: VERSAO });
    }
    return texto("Não encontrado.", 404);
  }

  if (metodo !== "POST") return texto("Método não permitido.", 405);

  if (p === "/api/vincular") {
    const k = `app-tent:${u.id}`, n = +(await env.SESSOES.get(k)) || 0;
    if (n >= TENTATIVAS) return json({ ok: false, erro: "Muitas tentativas. Tente de novo em 15 minutos ou fale com a logística." });
    const b = await corpoJson(req);
    const cel = String(b?.celular || "").replace(/\D/g, "").slice(-11), pin = String(b?.pin || "");
    if (!/^\d{10,11}$/.test(cel) || !/^\d{4,6}$/.test(pin)) return json({ ok: false, erro: "Preencha o celular cadastrado e o PIN." });
    if (!env.SUPABASE_SERVICO) return json({ ok: false, erro: "configuracao" });
    const r = await sbRpc(env, "srv_app_vincular", { p_portal: u.id, p_celular: cel, p_pin: pin }, env.SUPABASE_SERVICO);
    if (!r || !r.ok) {
      await env.SESSOES.put(k, String(n + 1), { expirationTtl: 900 });
      log({ ev: "vinculo_recusado", uid: u.id });
      return json({ ok: false, erro: (r && r.erro) || "Não foi possível confirmar agora." });
    }
    await env.SESSOES.delete(k);
    log({ ev: "vinculo", uid: u.id, tipo: r.tipo });
    const s = await sessaoApp(env, u, true);
    return json(s.erro ? { ok: false, erro: s.erro } : { ok: true, tipo: s.tipo, nome: s.nome, especialidade: s.especialidade });
  }

  if (p === "/api/sair") {
    const g = await env.SESSOES.get(chaveKv(u), "json");
    if (g && g.token) await encerrar(env, g);
    await env.SESSOES.delete(chaveKv(u));
    return json({ ok: true });
  }

  let m = p.match(/^\/sb\/rest\/v1\/rpc\/([a-z0-9_]{1,60})$/), tipo = "rpc";
  if (!m) { m = p.match(/^\/sb\/functions\/v1\/([a-z0-9-]{1,60})$/); tipo = "fn"; }
  if (!m) return texto("Não encontrado.", 404);
  const nome = m[1];
  const corpo = await corpoJson(req);
  if (!corpo) return json({ ok: false, erro: "Pedido inválido." }, 400);

  let s = await sessaoApp(env, u);
  if (s.erro) return json({ ok: false, erro: "sessao", motivo: s.erro });
  const lista = PERMITIDAS[s.tipo];
  if (tipo === "rpc" ? !lista.rpc.has(nome) : !lista.fn.has(nome)) {
    console.warn(JSON.stringify({ ev: "bloqueada", uid: u.id, app: s.tipo, tipo, nome }));
    return json({ ok: false, erro: "Função não permitida no Minha Rota pelo portal." }, 403);
  }
  const destino = tipo === "rpc" ? `${env.SUPABASE_URL}/rest/v1/rpc/${nome}` : `${env.SUPABASE_URL}/functions/v1/${nome}`;
  const chamar = token => {
    if (tipo === "rpc") { corpo.p_token = token; delete corpo.token; } else { corpo.token = token; delete corpo.p_token; }
    return fetch(destino, { method: "POST", headers: cabecalhosSb(env.SUPABASE_ANON), body: JSON.stringify(corpo) });
  };
  let r = await chamar(s.token), t = await r.text();
  // Sessão do app venceu (22h do motorista, 14 h, PIN trocado pela Central...): tenta abrir outra uma vez.
  if (r.ok && /"erro"\s*:\s*"sessao"/.test(t.slice(0, 200))) {
    s = await sessaoApp(env, u, true);
    if (s.erro) return json({ ok: false, erro: "sessao", motivo: s.erro });
    if (!PERMITIDAS[s.tipo][tipo === "rpc" ? "rpc" : "fn"].has(nome)) return json({ ok: false, erro: "sessao" });
    r = await chamar(s.token); t = await r.text();
  }
  return new Response(t, { status: r.status, headers: { ...SEG, "Content-Type": r.headers.get("content-type") || "application/json", "Cache-Control": "no-store" } });
}

// ---------- Área do Administrador do portal (aba "Minha Rota") ----------
// Só com a identidade assinada marcada adm: true, que o portal manda apenas da Área do Administrador.
async function interno(req, env, u, p) {
  if (!u.adm) return texto("Acesso restrito.", 403);
  if (!env.SUPABASE_SERVICO) return json({ ok: false, erro: "configuracao" }, 503);
  if (req.method === "GET" && p === "/interno/vinculos") {
    const r = await sbRpc(env, "srv_app_vinculos", {}, env.SUPABASE_SERVICO);
    return json({ ok: true, ...r });
  }
  if (req.method === "POST" && p === "/interno/desvincular") {
    const b = await corpoJson(req);
    const alvo = Number(b?.portal);
    if (!Number.isSafeInteger(alvo) || alvo <= 0) return json({ ok: false, erro: "Pedido inválido." }, 400);
    const r = await sbRpc(env, "srv_app_desvincular", { p_portal: alvo }, env.SUPABASE_SERVICO);
    // Sessões guardadas aqui para essa conta (qualquer login do portal) também saem.
    const { keys } = await env.SESSOES.list({ prefix: `app:${alvo}:` });
    await Promise.all(keys.map(k => env.SESSOES.delete(k.name)));
    log({ ev: "desvinculado", por: u.id, alvo, desligados: r?.desligados ?? 0 });
    return json({ ok: true, desligados: r?.desligados ?? 0 });
  }
  return texto("Não encontrado.", 404);
}
