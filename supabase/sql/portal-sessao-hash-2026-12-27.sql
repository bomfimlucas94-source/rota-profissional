-- =====================================================================
-- Minha Rota · Segurança: sessões da EQUIPE (Central) guardadas só como hash (Etapa 1 de 3)
-- Preparado em 27/12/2026. Testado num PostgreSQL local com as mesmas funções.
--
-- Antes: app_rota.sessoes_equipe.token guardava o token em texto puro (CWE-312, severidade média):
--        quem lesse a tabela conseguiria usar as sessões abertas.
-- Depois: a coluna token guarda só o SHA-256 do token (64 caracteres). O app continua recebendo e
--        enviando o mesmo token; o banco compara pelo hash.
--
-- O que muda:
--   1. Função app_rota._token_hash(texto) → sha256 em hexadecimal (só as funções do banco usam).
--   2. As sessões abertas são convertidas para hash NA MESMA OPERAÇÃO: ninguém é desconectado.
--   3. Funções que gravam ou procuram a sessão passam a usar o hash:
--      _sessao_eq, _sessao_log, _sessao_perfil, eq_login, eq_sair, eq_trocar_pin, srv_sessao_portal.
--   4. Correção da Fase 1: _sessao_log e _sessao_perfil passam a aceitar a sessão criada pelo portal
--      mesmo com PIN provisório (como _sessao_eq já aceitava).
--
-- Não muda: tabelas sessoes (profissionais) e mot_sessoes (motoristas) — Etapas 2 e 3.
-- Pode rodar de novo sem problema: só converte tokens que ainda não são hash.
-- =====================================================================
begin;

create or replace function app_rota._token_hash(p text)
 returns text
 language sql
 immutable
 set search_path to 'extensions', 'public'
as $function$ select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex') $function$;
revoke all on function app_rota._token_hash(text) from public, anon, authenticated;

-- Converte as sessões abertas (token em texto puro tem 48 caracteres; o hash tem 64)
update app_rota.sessoes_equipe set token = app_rota._token_hash(token) where length(token) <> 64;

create or replace function app_rota._sessao_eq(p_token text)
 returns bigint
 language sql
 security definer
 set search_path to 'app_rota'
as $function$
  select s.equipe_id from app_rota.sessoes_equipe s join app_rota.equipe e on e.id = s.equipe_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and e.ativo
    and (not e.trocar_pin or s.origem = 'portal') $function$;

CREATE OR REPLACE FUNCTION app_rota._sessao_log(p_token text)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  select s.equipe_id from app_rota.sessoes_equipe s join app_rota.equipe e on e.id = s.equipe_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and e.ativo and (not e.trocar_pin or s.origem = 'portal') and e.perfil = 'logistica' $function$;

CREATE OR REPLACE FUNCTION app_rota._sessao_perfil(p_token text)
 RETURNS text
 LANGUAGE sql
 STABLE
AS $function$
  select e.perfil from app_rota.sessoes_equipe s join app_rota.equipe e on e.id = s.equipe_id
   where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and e.ativo and (not e.trocar_pin or s.origem = 'portal') $function$;

CREATE OR REPLACE FUNCTION public.eq_login(p_celular text, p_pin text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare v app_rota.equipe; t text; cel text := regexp_replace(coalesce(p_celular,''), '\D', '', 'g');
begin
  select * into v from app_rota.equipe where celular = cel and ativo;
  if not found then return json_build_object('ok', false, 'erro', 'Celular ou PIN incorretos.'); end if;
  if v.bloqueado_ate is not null and v.bloqueado_ate > now() then
    return json_build_object('ok', false, 'erro', 'Muitas tentativas. Tente de novo em 15 minutos.'); end if;
  if v.pin_hash <> crypt(coalesce(p_pin,''), v.pin_hash) then
    update app_rota.equipe set falhas = falhas + 1,
      bloqueado_ate = case when falhas + 1 >= 5 then now() + interval '15 minutes' else null end where id = v.id;
    return json_build_object('ok', false, 'erro', 'Celular ou PIN incorretos.');
  end if;
  update app_rota.equipe set falhas = 0, bloqueado_ate = null where id = v.id;
  t := encode(gen_random_bytes(24), 'hex');
  insert into app_rota.sessoes_equipe (token, equipe_id) values (app_rota._token_hash(t), v.id);
  delete from app_rota.sessoes_equipe where expira_em < now();
  return json_build_object('ok', true, 'token', t, 'nome', v.nome, 'trocar_pin', v.trocar_pin, 'perfil', v.perfil);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_sair(p_token text)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  delete from app_rota.sessoes_equipe where token = app_rota._token_hash(p_token) returning json_build_object('ok', true)
$function$;

CREATE OR REPLACE FUNCTION public.eq_trocar_pin(p_token text, p_atual text, p_novo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare v app_rota.equipe; n text := coalesce(p_novo,'');
begin
  select e.* into v from app_rota.sessoes_equipe s join app_rota.equipe e on e.id = s.equipe_id where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and e.ativo;
  if not found then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if v.pin_hash <> crypt(coalesce(p_atual,''), v.pin_hash) then return json_build_object('ok', false, 'erro', 'O PIN atual não confere.'); end if;
  if n !~ '^\d{4,6}$' then return json_build_object('ok', false, 'erro', 'O novo PIN precisa ter de 4 a 6 números.'); end if;
  if v.pin_hash = crypt(n, v.pin_hash) then return json_build_object('ok', false, 'erro', 'O novo PIN precisa ser diferente do atual.'); end if;
  if app_rota._pin_fraco(n) then return json_build_object('ok', false, 'erro', 'Escolha um PIN menos óbvio (sem números repetidos ou em sequência).'); end if;
  update app_rota.equipe set pin_hash = crypt(n, gen_salt('bf')), trocar_pin = false, falhas = 0, bloqueado_ate = null where id = v.id;
  return json_build_object('ok', true);
end $function$;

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
  insert into app_rota.sessoes_equipe (token, equipe_id, origem) values (app_rota._token_hash(t), v.id, 'portal');
  delete from app_rota.sessoes_equipe where expira_em < now();
  return json_build_object('ok', true, 'token', t, 'nome', v.nome, 'perfil', v.perfil);
end $function$;

commit;

-- Conferência (deve dar 0: nenhuma sessão em texto puro):
--   select count(*) from app_rota.sessoes_equipe where length(token) <> 64;

-- =====================================================================
-- DESFAZER (só se precisar voltar atrás). Os hashes não voltam a ser tokens:
-- ao desfazer, todas as sessões da equipe são encerradas e cada pessoa entra de novo
-- (celular + PIN na Central antiga; pelo portal a sessão é recriada sozinha).
-- O bloco abaixo está no arquivo portal-sessao-hash-2026-12-27-desfazer.sql.
-- =====================================================================
