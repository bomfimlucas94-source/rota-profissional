import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

// Apaga os anexos de cards finalizados (entregue/cancelado) há mais de 10 dias.
// Chamado todo dia pelo pg_cron, com a chave guardada no Vault (limpeza_anexos_chave).
Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const chave = req.headers.get('x-chave-limpeza') || '';
  const { data: ok } = await admin.rpc('checar_chave_limpeza', { k: chave });
  if (!ok) return new Response(JSON.stringify({ erro: 'não autorizado' }), { status: 401 });
  const { data: itens, error } = await admin.rpc('anexos_para_limpar');
  if (error) return new Response(JSON.stringify({ erro: error.message }), { status: 500 });
  let removidos = 0;
  const lista = (itens || []) as { id: number; anexo_path: string }[];
  for (let i = 0; i < lista.length; i += 100) {
    const lote = lista.slice(i, i + 100);
    const { error: se } = await admin.storage.from('anexos').remove(lote.map((x) => x.anexo_path));
    if (se) return new Response(JSON.stringify({ erro: se.message, removidos }), { status: 500 });
    const { error: ue } = await admin.from('mensagens').update({ anexo_removido: true }).in('id', lote.map((x) => x.id));
    if (ue) return new Response(JSON.stringify({ erro: ue.message, removidos }), { status: 500 });
    removidos += lote.length;
  }
  return new Response(JSON.stringify({ removidos }), { headers: { 'Content-Type': 'application/json' } });
});
