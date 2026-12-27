import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const resp = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const EQUIPES = ['Farmácia', 'Logística'];
const equipeOk = (e: unknown) => (EQUIPES.includes(String(e)) ? String(e) : null);
const jaExiste = (m: string) => /already|registered|exists/i.test(m) ? 'Já existe um usuário com esse e-mail.' : m;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u, error: ue } = await admin.auth.getUser(token);
    if (ue || !u?.user) return resp({ erro: 'Sessão inválida. Entre de novo.' }, 401);
    const { data: me } = await admin.from('perfis').select('admin').eq('id', u.user.id).maybeSingle();
    if (!me?.admin) return resp({ erro: 'Só administradores podem gerenciar usuários.' }, 403);

    const b = await req.json().catch(() => ({}));
    const acao = b.acao;

    if (acao === 'listar') {
      const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (error) return resp({ erro: error.message }, 400);
      const { data: ps } = await admin.from('perfis').select('id,nome,admin,ativo,equipe');
      const pm = new Map((ps || []).map((p: any) => [p.id, p]));
      const lista = data.users.map((x: any) => {
        const p: any = pm.get(x.id) || {};
        return {
          id: x.id, email: x.email, nome: p.nome || '', admin: !!p.admin, equipe: p.equipe || '',
          ativo: p.ativo !== false && !(x.banned_until && new Date(x.banned_until) > new Date()),
          convidado: !!x.invited_at && !x.last_sign_in_at,
          criado: x.created_at, ultimo: x.last_sign_in_at,
        };
      }).sort((a: any, b: any) => (a.nome || a.email).localeCompare(b.nome || b.email));
      return resp({ usuarios: lista });
    }

    if (acao === 'criar' || acao === 'convidar') {
      const email = String(b.email || '').trim().toLowerCase();
      const nome = String(b.nome || '').trim();
      if (!email || !nome) return resp({ erro: 'Preencha nome e e-mail.' }, 400);
      let id: string;
      if (acao === 'criar') {
        const senha = String(b.senha || '');
        if (senha.length < 6) return resp({ erro: 'A senha precisa ter pelo menos 6 caracteres.' }, 400);
        const { data, error } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true });
        if (error) return resp({ erro: jaExiste(error.message) }, 400);
        id = data.user.id;
      } else {
        const redirectTo = typeof b.redirectTo === 'string' && /^https:\/\//.test(b.redirectTo) ? b.redirectTo : undefined;
        const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo, data: { nome } });
        if (error) return resp({ erro: jaExiste(error.message) }, 400);
        id = data.user.id;
      }
      await admin.from('perfis').upsert({ id, nome, admin: !!b.admin, ativo: true, equipe: equipeOk(b.equipe) });
      return resp({ ok: true });
    }

    const id = String(b.id || '');
    if (!id) return resp({ erro: 'Usuário não informado.' }, 400);

    if (acao === 'editar') {
      const nome = String(b.nome || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      if (!nome || !email) return resp({ erro: 'Nome e e-mail são obrigatórios.' }, 400);
      const { data: atual, error: ge } = await admin.auth.admin.getUserById(id);
      if (ge || !atual?.user) return resp({ erro: 'Usuário não encontrado.' }, 404);
      if ((atual.user.email || '').toLowerCase() !== email) {
        const { error } = await admin.auth.admin.updateUserById(id, { email, email_confirm: true });
        if (error) return resp({ erro: jaExiste(error.message) }, 400);
      }
      const { error } = await admin.from('perfis').upsert({ id, nome, equipe: equipeOk(b.equipe) });
      return error ? resp({ erro: error.message }, 400) : resp({ ok: true });
    }

    if (acao === 'reenviar') {
      const { data: atual } = await admin.auth.admin.getUserById(id);
      const email = atual?.user?.email;
      if (!email) return resp({ erro: 'Usuário não encontrado.' }, 404);
      const redirectTo = typeof b.redirectTo === 'string' && /^https:\/\//.test(b.redirectTo) ? b.redirectTo : undefined;
      const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo });
      return error ? resp({ erro: error.message }, 400) : resp({ ok: true });
    }

    if (acao === 'senha') {
      const senha = String(b.senha || '');
      if (senha.length < 6) return resp({ erro: 'A senha precisa ter pelo menos 6 caracteres.' }, 400);
      const { error } = await admin.auth.admin.updateUserById(id, { password: senha });
      return error ? resp({ erro: error.message }, 400) : resp({ ok: true });
    }

    if (acao === 'ativo') {
      if (id === u.user.id) return resp({ erro: 'Você não pode desativar a sua própria conta.' }, 400);
      const ativo = !!b.ativo;
      const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: ativo ? 'none' : '876000h' });
      if (error) return resp({ erro: error.message }, 400);
      await admin.from('perfis').update({ ativo }).eq('id', id);
      return resp({ ok: true });
    }

    if (acao === 'admin') {
      if (id === u.user.id) return resp({ erro: 'Você não pode tirar o seu próprio acesso de administrador.' }, 400);
      const { error } = await admin.from('perfis').update({ admin: !!b.admin }).eq('id', id);
      return error ? resp({ erro: error.message }, 400) : resp({ ok: true });
    }

    if (acao === 'nome') {
      const nome = String(b.nome || '').trim();
      if (!nome) return resp({ erro: 'Nome vazio.' }, 400);
      const { error } = await admin.from('perfis').upsert({ id, nome });
      return error ? resp({ erro: error.message }, 400) : resp({ ok: true });
    }

    return resp({ erro: 'Ação desconhecida.' }, 400);
  } catch (e) {
    return resp({ erro: String((e as Error)?.message || e) }, 500);
  }
});
