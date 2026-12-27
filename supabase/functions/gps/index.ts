// Minha Rota · recebe a posição do celular do motorista terceirizado enviada pelo app Traccar Client.
// Aceita o formato antigo (parâmetros id, lat, lon, timestamp…) e o novo (JSON com location.coords e device_id).
// Só guarda a posição se o motorista estiver com plantão aberto no Minha Rota.
const URL_ = Deno.env.get("SUPABASE_URL")!, SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ok = (s = 200) => new Response("OK", { status: s, headers: { "Content-Type": "text/plain" } });
async function ponto(p: Record<string, unknown>) {
  const r = await fetch(`${URL_}/rest/v1/rpc/srv_gps_ponto`, { method: "POST", headers: { apikey: SRV, Authorization: "Bearer " + SRV, "Content-Type": "application/json" }, body: JSON.stringify(p) });
  return r.ok ? r.json() : null;
}
const num = (v: unknown) => { const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN; return isFinite(n) ? n : null; };
function quando(v: unknown) {
  if (v == null || v === "") return null;
  const n = num(v);
  if (n != null && /^\d+(\.\d+)?$/.test(String(v))) return new Date(n > 1e12 ? n : n * 1000).toISOString(); // segundos ou ms
  const d = new Date(String(v)); return isNaN(+d) ? null : d.toISOString();
}
Deno.serve(async (req: Request) => {
  try {
    const u = new URL(req.url);
    const q: Record<string, string> = Object.fromEntries(u.searchParams.entries());
    let corpo: any = null;
    if (req.method === "POST") {
      const txt = await req.text();
      if (txt) {
        try { corpo = JSON.parse(txt); } catch { new URLSearchParams(txt).forEach((v, k) => (q[k] = v)); }
      }
    }
    const pts: any[] = [];
    if (corpo && (corpo.location || corpo.device_id)) {
      const locs = Array.isArray(corpo.location) ? corpo.location : corpo.location ? [corpo.location] : [];
      const id = String(corpo.device_id || q.id || q.deviceid || "").trim();
      for (const l of locs) {
        const c = l.coords || {};
        pts.push({ id, lat: num(c.latitude), lng: num(c.longitude), em: quando(l.timestamp), vel: c.speed != null && num(c.speed)! >= 0 ? num(c.speed)! * 3.6 : null, prec: num(c.accuracy), bat: l.battery?.level != null ? num(l.battery.level)! * 100 : null });
      }
    } else if (corpo && corpo.id && (corpo.lat ?? corpo.latitude) != null) {
      pts.push({ id: String(corpo.id), lat: num(corpo.lat ?? corpo.latitude), lng: num(corpo.lon ?? corpo.lng ?? corpo.longitude), em: quando(corpo.timestamp), vel: num(corpo.speed), prec: num(corpo.accuracy), bat: num(corpo.batt) });
    } else {
      const id = String(q.id || q.deviceid || "").trim();
      // formato OsmAnd: speed em nós
      pts.push({ id, lat: num(q.lat), lng: num(q.lon ?? q.lng), em: quando(q.timestamp), vel: num(q.speed) != null ? num(q.speed)! * 1.852 : null, prec: num(q.accuracy ?? q.hdop), bat: num(q.batt) });
    }
    for (const p of pts) {
      if (!p.id || p.lat == null || p.lng == null) continue;
      await ponto({ p_codigo: p.id, p_mot: null, p_lat: p.lat, p_lng: p.lng, p_em: p.em, p_vel: p.vel, p_prec: p.prec, p_bat: p.bat, p_fonte: "traccar" });
    }
    return ok();
  } catch {
    return ok(); // nunca devolve erro ao app, para ele não ficar reenviando sem parar
  }
});
