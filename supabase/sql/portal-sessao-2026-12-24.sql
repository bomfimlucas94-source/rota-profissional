-- =====================================================================
-- Minha Rota · Fase 1: Central de Operações dentro do Portal Logística
-- RASCUNHO para revisão do Lucas (24/12/2026). Não rodar sem revisar.
--
-- O que faz:
--   1. equipe.email: liga a pessoa da Central ao login do Portal (e-mail corporativo).
--   2. sessoes_equipe.origem: marca as sessões criadas pelo portal ('portal') e as do PIN ('pin').
--   3. _sessao_eq: sessão do portal vale mesmo se a pessoa ainda estiver com PIN provisório
--      (o PIN não é usado pelo portal; a sessão do PIN continua exigindo a troca, como hoje).
--   4. srv_sessao_portal(p_email): cria a sessão da equipe do mesmo jeito que o eq_login,
--      mas sem PIN. Só a chave de SERVIÇO executa (o Worker "minharota-central" do Cloudflare).
--      A chave pública (anon) NÃO executa: ninguém consegue chamar pelo navegador.
--
-- Não muda: eq_login, eq_sair, as funções eq_*/app_*/mot_*, o app do motorista e o do profissional.
-- Para desfazer: bloco "DESFAZER" no fim do arquivo.
--
-- Conferir antes de rodar (a exportação de 22/12 veio cortada em 100 linhas):
--   * se app_rota.sessoes_equipe tem só (token, equipe_id, expira_em, ...) e o default de expira_em;
--   * se não existe outra função que crie sessão em sessoes_equipe (inserts sem a coluna origem
--     continuam valendo: o default é 'pin').
-- =====================================================================
begin;

-- 1. E-mail corporativo de cada pessoa da equipe (único, sem diferenciar maiúsculas)
alter table app_rota.equipe add column if not exists email text;
create unique index if not exists equipe_email_unico on app_rota.equipe (lower(email)) where email is not null;

-- 2. Origem da sessão
alter table app_rota.sessoes_equipe add column if not exists origem text not null default 'pin';

-- 3. Sessão válida: igual a hoje, mais a exceção da sessão criada pelo portal
create or replace function app_rota._sessao_eq(p_token text)
 returns bigint
 language sql
 security definer
 set search_path to 'app_rota'
as $function$
  select s.equipe_id from app_rota.sessoes_equipe s join app_rota.equipe e on e.id = s.equipe_id
  where s.token = p_token and s.expira_em > now() and e.ativo
    and (not e.trocar_pin or s.origem = 'portal') $function$;

-- 4. Sessão da equipe a partir do login do portal (só a chave de serviço)
create or replace function public.srv_sessao_portal(p_email text)
 returns json
 language plpgsql
 security definer
 set search_path to 'app_rota', 'extensions', 'public'
as $function$
declare v app_rota.equipe; t text; em text := lower(trim(coalesce(p_email, '')));
begin
  if em !~ '^[a-z0-9._%+-]+@solarcuidados\.com\.br$' then
    return json_build_object('ok', false, 'erro', 'email'); end if;
  select * into v from app_rota.equipe where lower(email) = em and ativo;
  if not found then return json_build_object('ok', false, 'erro', 'sem_cadastro'); end if;
  t := encode(gen_random_bytes(24), 'hex');
  insert into app_rota.sessoes_equipe (token, equipe_id, origem) values (t, v.id, 'portal');
  delete from app_rota.sessoes_equipe where expira_em < now();
  return json_build_object('ok', true, 'token', t, 'nome', v.nome, 'perfil', v.perfil);
end $function$;

revoke all on function public.srv_sessao_portal(text) from public, anon, authenticated;
grant execute on function public.srv_sessao_portal(text) to service_role;

commit;

-- Conferência depois de rodar (deve mostrar só postgres e service_role):
--   select array_to_string(proacl, ', ') from pg_proc where proname = 'srv_sessao_portal';

-- Cadastro dos e-mails (um por pessoa; trocar os valores):
--   update app_rota.equipe set email = 'nome.sobrenome@solarcuidados.com.br' where id = 123;

-- =====================================================================
-- SUGESTÃO PARA DEPOIS (não faz parte da Fase 1): guardar só o hash do token.
-- Hoje sessoes_equipe.token fica em texto puro (CWE-312, severidade média): quem conseguir ler a
-- tabela usa as sessões abertas. Trocar para sha256(token) exige mudar eq_login, _sessao_eq,
-- eq_sair e srv_sessao_portal juntos — fazer numa etapa própria, com teste.
-- =====================================================================

-- =====================================================================
-- DESFAZER (só se precisar voltar atrás)
-- begin;
-- drop function if exists public.srv_sessao_portal(text);
-- create or replace function app_rota._sessao_eq(p_token text) returns bigint language sql security definer
--   set search_path to 'app_rota' as $function$
--   select s.equipe_id from app_rota.sessoes_equipe s join app_rota.equipe e on e.id = s.equipe_id
--   where s.token = p_token and s.expira_em > now() and e.ativo and not e.trocar_pin $function$;
-- delete from app_rota.sessoes_equipe where origem = 'portal';
-- alter table app_rota.sessoes_equipe drop column if exists origem;
-- drop index if exists app_rota.equipe_email_unico;
-- alter table app_rota.equipe drop column if exists email;
-- commit;
-- =====================================================================
