-- Minha Rota · Fase 2, item 3 (29/12/2026): apps do profissional e do motorista pelo login do Portal Logística.
--
-- O que faz:
--   1. Liga a conta do portal ao cadastro do app: coluna portal_id (id do usuário no D1 do portal) em
--      app_rota.profissionais e app_rota.mot_app, única em cada tabela.
--   2. Marca a origem da sessão (coluna origem: 'pin' = celular + PIN, 'portal' = aberta pelo Worker do portal)
--      em app_rota.sessoes e app_rota.mot_sessoes. Sessão do portal não depende de PIN, então o
--      "trocar PIN provisório" não bloqueia quem entra pelo portal.
--   3. Funções só para o Worker (service_role):
--        srv_app_vincular(portal, celular, pin)  1º acesso: a pessoa confirma o celular + PIN de hoje uma vez
--        srv_app_sessao(portal, expira, inicio)  abre a sessão do app (no máximo 14 h e nunca além da sessão do portal)
--        srv_app_desvincular(portal)             desfaz a ligação e encerra as sessões do portal
--      Motoristas: a derrubada das 22h continua valendo. A sessão do app do motorista termina às 22h
--      (horário de Brasília) e, depois disso, só reabre com um login NOVO no portal (sessão do portal iniciada
--      depois das 22h mais recentes) — o equivalente a digitar o PIN de novo.
--   4. Correção de segurança em app_login: motorista sem PIN cadastrado (pin_hash vazio) entrava com qualquer PIN
--      (comparação com NULL não barrava). Agora é recusado.
--
-- Pré-requisito: etapas de 27/12 e 28/12 (tokens com hash). Desfazer: portal-apps-2026-12-29-desfazer.sql

do $$ begin
  if to_regproc('app_rota._token_hash') is null
     or not exists (select 1 from pg_proc where proname = 'app_login' and prosrc like '%_token_hash%') then
    raise exception 'Rode antes portal-sessao-hash-2026-12-27.sql e portal-sessao-hash-2026-12-28.sql.';
  end if;
end $$;

-- ---------- 1 e 2: colunas ----------
alter table app_rota.profissionais add column if not exists portal_id bigint;
alter table app_rota.mot_app       add column if not exists portal_id bigint;
create unique index if not exists profissionais_portal_id_key on app_rota.profissionais (portal_id) where portal_id is not null;
create unique index if not exists mot_app_portal_id_key       on app_rota.mot_app (portal_id)       where portal_id is not null;

alter table app_rota.sessoes     add column if not exists origem text not null default 'pin';
alter table app_rota.mot_sessoes add column if not exists origem text not null default 'pin';
do $$ begin
  alter table app_rota.sessoes     add constraint sessoes_origem_check     check (origem in ('pin', 'portal'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table app_rota.mot_sessoes add constraint mot_sessoes_origem_check check (origem in ('pin', 'portal'));
exception when duplicate_object then null; end $$;

-- ---------- validação das sessões: PIN provisório não bloqueia sessão do portal ----------
CREATE OR REPLACE FUNCTION app_rota._sessao(p_token text)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  select s.profissional_id from app_rota.sessoes s join app_rota.profissionais p on p.id = s.profissional_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and p.ativo and (not p.trocar_pin or s.origem = 'portal') and not s.leitura $function$;

CREATE OR REPLACE FUNCTION app_rota._sessao_ler(p_token text)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  select s.profissional_id from app_rota.sessoes s join app_rota.profissionais p on p.id = s.profissional_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and p.ativo and (s.leitura or not p.trocar_pin or s.origem = 'portal') $function$;

CREATE OR REPLACE FUNCTION app_rota._mot_sessao(p_token text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
  select s.motorista_id from app_rota.mot_sessoes s join app_rota.mot_app m on m.id = s.motorista_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and m.ativo and (not m.trocar_pin or s.origem = 'portal') and not s.leitura $function$;

CREATE OR REPLACE FUNCTION app_rota._mot_sessao_ler(p_token text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
  select s.motorista_id from app_rota.mot_sessoes s join app_rota.mot_app m on m.id = s.motorista_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and m.ativo and (s.leitura or not m.trocar_pin or s.origem = 'portal') $function$;

-- ---------- 4: app_login recusa motorista sem PIN cadastrado ----------
CREATE OR REPLACE FUNCTION public.app_login(p_celular text, p_pin text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare v app_rota.profissionais; m app_rota.mot_app; t text; cel text := regexp_replace(coalesce(p_celular,''), '\D', '', 'g');
begin
  select * into v from app_rota.profissionais where celular = cel and ativo;
  if not found then
    select * into m from app_rota.mot_app where celular = cel and ativo;
    if not found then return json_build_object('ok', false, 'erro', 'Celular ou PIN incorretos.'); end if;
    if m.bloqueado_ate is not null and m.bloqueado_ate > now() then
      return json_build_object('ok', false, 'erro', 'Muitas tentativas. Tente de novo em 15 minutos ou fale com a logística.'); end if;
    if m.pin_hash is null or m.pin_hash is distinct from crypt(coalesce(p_pin,''), m.pin_hash) then
      update app_rota.mot_app set falhas = falhas + 1, bloqueado_ate = case when falhas + 1 >= 5 then now() + interval '15 minutes' else null end where id = m.id;
      return json_build_object('ok', false, 'erro', 'Celular ou PIN incorretos.'); end if;
    update app_rota.mot_app set falhas = 0, bloqueado_ate = null where id = m.id;
    t := encode(gen_random_bytes(24), 'hex');
    insert into app_rota.mot_sessoes (token, motorista_id) values (app_rota._token_hash(t), m.id);
    delete from app_rota.mot_sessoes where expira_em < now();
    return json_build_object('ok', true, 'tipo', 'motorista', 'token', t, 'nome', m.nome, 'trocar_pin', m.trocar_pin);
  end if;
  if v.bloqueado_ate is not null and v.bloqueado_ate > now() then
    return json_build_object('ok', false, 'erro', 'Muitas tentativas. Tente de novo em 15 minutos ou fale com a logística.');
  end if;
  if v.pin_hash is distinct from crypt(coalesce(p_pin,''), v.pin_hash) then
    update app_rota.profissionais set falhas = falhas + 1,
      bloqueado_ate = case when falhas + 1 >= 5 then now() + interval '15 minutes' else null end where id = v.id;
    return json_build_object('ok', false, 'erro', 'Celular ou PIN incorretos.');
  end if;
  update app_rota.profissionais set falhas = 0, bloqueado_ate = null where id = v.id;
  t := encode(gen_random_bytes(24), 'hex');
  insert into app_rota.sessoes (token, profissional_id) values (app_rota._token_hash(t), v.id);
  delete from app_rota.sessoes where expira_em < now();
  return json_build_object('ok', true, 'tipo', 'profissional', 'token', t, 'nome', v.nome, 'especialidade', v.especialidade, 'trocar_pin', v.trocar_pin);
end $function$;

-- ---------- 3: funções do Worker ----------
drop function if exists public.srv_app_sessao(bigint, timestamptz);   -- versão sem p_inicio (se existir de um teste)
-- 1º acesso: liga a conta do portal ao cadastro do app conferindo o celular + PIN de hoje (mesmo bloqueio de 5 erros / 15 min).
CREATE OR REPLACE FUNCTION public.srv_app_vincular(p_portal bigint, p_celular text, p_pin text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare v app_rota.profissionais; m app_rota.mot_app; cel text := regexp_replace(coalesce(p_celular,''), '\D', '', 'g');
  errado constant text := 'Celular ou PIN incorretos.';
  muitas constant text := 'Muitas tentativas. Tente de novo em 15 minutos ou fale com a logística.';
begin
  if p_portal is null or p_portal <= 0 then return json_build_object('ok', false, 'erro', 'Conta do portal inválida.'); end if;
  if exists (select 1 from app_rota.profissionais where portal_id = p_portal) or exists (select 1 from app_rota.mot_app where portal_id = p_portal) then
    return json_build_object('ok', false, 'erro', 'Sua conta do portal já está ligada a um cadastro do Minha Rota.'); end if;
  select * into v from app_rota.profissionais where celular = cel and ativo;
  if found then
    if v.bloqueado_ate is not null and v.bloqueado_ate > now() then return json_build_object('ok', false, 'erro', muitas); end if;
    if v.pin_hash is distinct from crypt(coalesce(p_pin,''), v.pin_hash) then
      update app_rota.profissionais set falhas = falhas + 1, bloqueado_ate = case when falhas + 1 >= 5 then now() + interval '15 minutes' else null end where id = v.id;
      return json_build_object('ok', false, 'erro', errado); end if;
    if v.portal_id is not null then
      return json_build_object('ok', false, 'erro', 'Este cadastro já está ligado a outra conta do portal. Fale com a Logística.'); end if;
    update app_rota.profissionais set portal_id = p_portal, falhas = 0, bloqueado_ate = null where id = v.id;
    return json_build_object('ok', true, 'tipo', 'profissional', 'nome', v.nome);
  end if;
  select * into m from app_rota.mot_app where celular = cel and ativo;
  if not found then return json_build_object('ok', false, 'erro', errado); end if;
  if m.bloqueado_ate is not null and m.bloqueado_ate > now() then return json_build_object('ok', false, 'erro', muitas); end if;
  if m.pin_hash is null or m.pin_hash is distinct from crypt(coalesce(p_pin,''), m.pin_hash) then
    update app_rota.mot_app set falhas = falhas + 1, bloqueado_ate = case when falhas + 1 >= 5 then now() + interval '15 minutes' else null end where id = m.id;
    return json_build_object('ok', false, 'erro', errado); end if;
  if m.portal_id is not null then
    return json_build_object('ok', false, 'erro', 'Este cadastro já está ligado a outra conta do portal. Fale com a Logística.'); end if;
  update app_rota.mot_app set portal_id = p_portal, falhas = 0, bloqueado_ate = null where id = m.id;
  return json_build_object('ok', true, 'tipo', 'motorista', 'nome', m.nome);
end $function$;

-- Abre a sessão do app para a conta do portal já ligada. Dura até p_expira (fim da sessão do portal), no máximo 14 h.
-- Devolve o mesmo formato de app_login (token só aqui; no banco fica o hash). trocar_pin sempre false: não há PIN no portal.
-- p_inicio = hora do login no portal. Motorista: precisa ser depois das 22h mais recentes (senão 'derrubada': o Worker
-- manda a pessoa entrar de novo no portal) e a sessão do app vai no máximo até as próximas 22h.
CREATE OR REPLACE FUNCTION public.srv_app_sessao(p_portal bigint, p_expira timestamptz DEFAULT NULL, p_inicio timestamptz DEFAULT NULL)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare v app_rota.profissionais; m app_rota.mot_app; t text; corte timestamptz;
  ate timestamptz := least(coalesce(p_expira, now() + interval '14 hours'), now() + interval '14 hours');
begin
  if p_portal is null or p_portal <= 0 then return json_build_object('ok', false, 'erro', 'Conta do portal inválida.'); end if;
  if ate <= now() + interval '1 minute' then return json_build_object('ok', false, 'erro', 'expirou'); end if;
  select * into v from app_rota.profissionais where portal_id = p_portal;
  if found then
    if not v.ativo then return json_build_object('ok', false, 'erro', 'inativo'); end if;
    t := encode(gen_random_bytes(24), 'hex');
    insert into app_rota.sessoes (token, profissional_id, expira_em, origem) values (app_rota._token_hash(t), v.id, ate, 'portal');
    delete from app_rota.sessoes where expira_em < now();
    return json_build_object('ok', true, 'tipo', 'profissional', 'token', t, 'nome', v.nome, 'especialidade', v.especialidade, 'trocar_pin', false, 'expira', ate);
  end if;
  select * into m from app_rota.mot_app where portal_id = p_portal;
  if found then
    if not m.ativo then return json_build_object('ok', false, 'erro', 'inativo'); end if;
    corte := (date_trunc('day', now() at time zone 'America/Sao_Paulo') + interval '22 hours') at time zone 'America/Sao_Paulo';
    if corte > now() then corte := corte - interval '1 day'; end if;          -- 22h mais recentes
    if p_inicio is null or p_inicio < corte then return json_build_object('ok', false, 'erro', 'derrubada'); end if;
    ate := least(ate, corte + interval '1 day');                                 -- até as próximas 22h
    t := encode(gen_random_bytes(24), 'hex');
    insert into app_rota.mot_sessoes (token, motorista_id, expira_em, origem) values (app_rota._token_hash(t), m.id, ate, 'portal');
    delete from app_rota.mot_sessoes where expira_em < now();
    return json_build_object('ok', true, 'tipo', 'motorista', 'token', t, 'nome', m.nome, 'trocar_pin', false, 'expira', ate);
  end if;
  return json_build_object('ok', false, 'erro', 'sem_vinculo');
end $function$;

-- Desfaz a ligação (troca de cadastro, conta bloqueada no portal) e encerra as sessões abertas pelo portal.
CREATE OR REPLACE FUNCTION public.srv_app_desvincular(p_portal bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare np int; nm int;
begin
  delete from app_rota.sessoes s using app_rota.profissionais p where p.id = s.profissional_id and p.portal_id = p_portal and s.origem = 'portal';
  delete from app_rota.mot_sessoes s using app_rota.mot_app m where m.id = s.motorista_id and m.portal_id = p_portal and s.origem = 'portal';
  update app_rota.profissionais set portal_id = null where portal_id = p_portal; get diagnostics np = row_count;
  update app_rota.mot_app set portal_id = null where portal_id = p_portal; get diagnostics nm = row_count;
  return json_build_object('ok', true, 'desligados', np + nm);
end $function$;

-- Só o Worker (chave secreta = service_role) chama as funções novas.
revoke all on function public.srv_app_vincular(bigint, text, text) from public, anon, authenticated;
revoke all on function public.srv_app_sessao(bigint, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.srv_app_desvincular(bigint) from public, anon, authenticated;
grant execute on function public.srv_app_vincular(bigint, text, text) to service_role;
grant execute on function public.srv_app_sessao(bigint, timestamptz, timestamptz) to service_role;
grant execute on function public.srv_app_desvincular(bigint) to service_role;
