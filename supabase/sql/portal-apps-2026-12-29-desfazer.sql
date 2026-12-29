-- Desfaz portal-apps-2026-12-29.sql: volta as validações de sessão e o app_login de 28/12,
-- apaga as funções do Worker, as sessões abertas pelo portal e as colunas portal_id / origem.
-- Atenção: as ligações portal ↔ cadastro (portal_id) se perdem.

drop function if exists public.srv_app_vincular(bigint, text, text);
drop function if exists public.srv_app_sessao(bigint, timestamptz, timestamptz);
drop function if exists public.srv_app_sessao(bigint, timestamptz);
drop function if exists public.srv_app_desvincular(bigint);

CREATE OR REPLACE FUNCTION app_rota._sessao(p_token text)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  select s.profissional_id from app_rota.sessoes s join app_rota.profissionais p on p.id = s.profissional_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and p.ativo and not p.trocar_pin and not s.leitura $function$;

CREATE OR REPLACE FUNCTION app_rota._sessao_ler(p_token text)
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  select s.profissional_id from app_rota.sessoes s join app_rota.profissionais p on p.id = s.profissional_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and p.ativo and (s.leitura or not p.trocar_pin) $function$;

CREATE OR REPLACE FUNCTION app_rota._mot_sessao(p_token text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
  select s.motorista_id from app_rota.mot_sessoes s join app_rota.mot_app m on m.id = s.motorista_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and m.ativo and not m.trocar_pin and not s.leitura $function$;

CREATE OR REPLACE FUNCTION app_rota._mot_sessao_ler(p_token text)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
  select s.motorista_id from app_rota.mot_sessoes s join app_rota.mot_app m on m.id = s.motorista_id
  where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and m.ativo and (s.leitura or not m.trocar_pin) $function$;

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
    if m.pin_hash <> crypt(coalesce(p_pin,''), m.pin_hash) then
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
  if v.pin_hash <> crypt(coalesce(p_pin,''), v.pin_hash) then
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

delete from app_rota.sessoes where origem = 'portal';
delete from app_rota.mot_sessoes where origem = 'portal';
alter table app_rota.sessoes drop constraint if exists sessoes_origem_check, drop column if exists origem;
alter table app_rota.mot_sessoes drop constraint if exists mot_sessoes_origem_check, drop column if exists origem;
drop index if exists app_rota.profissionais_portal_id_key;
drop index if exists app_rota.mot_app_portal_id_key;
alter table app_rota.profissionais drop column if exists portal_id;
alter table app_rota.mot_app drop column if exists portal_id;
