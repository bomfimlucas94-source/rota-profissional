-- =====================================================================
-- Minha Rota · Segurança: sessões dos PROFISSIONAIS e dos MOTORISTAS guardadas só como hash (Etapas 2 e 3)
-- Preparado em 28/12/2026. Testado num PostgreSQL local com as 58 tabelas e as 212 funções reais
-- (exportação de 26/12) já com a Fase 1 e a Etapa 1 aplicadas.
--
-- Antes: app_rota.sessoes (profissionais, 30 dias) e app_rota.mot_sessoes (motoristas, 16 h) guardavam o
--        token em texto puro (CWE-312): quem lesse a tabela usaria as sessões abertas.
-- Depois: as colunas token guardam só o SHA-256 (64 caracteres). Apps e funções de servidor continuam
--        recebendo e enviando o mesmo token; o banco compara pelo hash.
--
-- Usa a função app_rota._token_hash criada na Etapa 1 (portal-sessao-hash-2026-12-27.sql).
-- Sessões abertas convertidas NA MESMA OPERAÇÃO: ninguém é desconectado (nem o "Ver como" de 30 min).
-- Funções alteradas (só a linha que grava ou procura o token):
--   profissionais: _sessao, _sessao_ler, app_login, app_sair, app_trocar_pin, app_canal, app_chat,
--                  app_minhas_rotas, eq_ver_como
--   motoristas:    _mot_sessao, _mot_sessao_ler, _mot_leitura, mot_sair, mot_trocar_pin, eq_ver_motorista
--                  (app_login também grava a sessão do motorista)
-- Não muda: Edge Functions (nenhuma lê as tabelas de sessão direto), apps, Central.
-- Pode rodar de novo sem problema: só converte tokens que ainda não são hash.
-- =====================================================================
begin;

do $$ begin
  if to_regprocedure('app_rota._token_hash(text)') is null then
    raise exception 'Rode antes a Etapa 1 (portal-sessao-hash-2026-12-27.sql).';
  end if;
end $$;

update app_rota.sessoes set token = app_rota._token_hash(token) where length(token) <> 64;
update app_rota.mot_sessoes set token = app_rota._token_hash(token) where length(token) <> 64;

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

CREATE OR REPLACE FUNCTION public.app_sair(p_token text)
 RETURNS json
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  delete from app_rota.sessoes where token = app_rota._token_hash(p_token) returning json_build_object('ok', true)
$function$;

CREATE OR REPLACE FUNCTION public.app_trocar_pin(p_token text, p_atual text, p_novo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare v app_rota.profissionais; n text := coalesce(p_novo,'');
begin
  select p.* into v from app_rota.sessoes s join app_rota.profissionais p on p.id = s.profissional_id
   where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and p.ativo and not s.leitura;
  if not found then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if v.pin_hash <> crypt(coalesce(p_atual,''), v.pin_hash) then return json_build_object('ok', false, 'erro', 'O PIN atual não confere.'); end if;
  if n !~ '^\d{4,6}$' then return json_build_object('ok', false, 'erro', 'O novo PIN precisa ter de 4 a 6 números.'); end if;
  if v.pin_hash = crypt(n, v.pin_hash) then return json_build_object('ok', false, 'erro', 'O novo PIN precisa ser diferente do atual.'); end if;
  if n ~ '^(\d)\1+$' or '0123456789' like '%'||n||'%' or '9876543210' like '%'||n||'%' then
    return json_build_object('ok', false, 'erro', 'Escolha um PIN menos óbvio (sem números repetidos ou em sequência).'); end if;
  update app_rota.profissionais set pin_hash = crypt(n, gen_salt('bf')), trocar_pin = false, falhas = 0, bloqueado_ate = null where id = v.id;
  return json_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.app_canal(p_token text, p_ler boolean DEFAULT true)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao_ler(p_token); ler boolean; n int;
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  ler := exists (select 1 from app_rota.sessoes x where x.token = app_rota._token_hash(p_token) and x.leitura);
  n := app_rota._canal_nao_lidas('profissional', pid);
  if not coalesce(p_ler, true) then return json_build_object('ok', true, 'nao_lidas', n); end if;
  if not ler then insert into app_rota.canal_lido(tipo, uid, lido_usuario) values ('profissional', pid, now()) on conflict (tipo, uid) do update set lido_usuario = now(); n := 0; end if;
  return json_build_object('ok', true, 'nao_lidas', n, 'msgs', app_rota._canal_json('profissional', pid));
end $function$;

CREATE OR REPLACE FUNCTION public.app_chat(p_token text, p_rota bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao_ler(p_token); ro app_rota.rotas; mot text; ler boolean;
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select * into ro from app_rota.rotas where id = p_rota and profissional_id = pid;
  if not found then return json_build_object('ok', false, 'erro', 'Rota não encontrada.'); end if;
  ler := exists (select 1 from app_rota.sessoes x where x.token = app_rota._token_hash(p_token) and x.leitura);
  if not ler then update app_rota.chat_msgs set lida_med = now() where rota_id = ro.id and de <> 'medico' and lida_med is null; end if;
  select m.nome into mot from app_rota.mot_app m where m.ativo and ((m.sr_id is not null and m.sr_id = ro.sr_driver_id) or (ro.motorista is not null and app_rota._nome_casa(m.nome, ro.motorista))) limit 1;
  return json_build_object('ok', true, 'aberta', app_rota._chat_aberta(ro.data), 'amanha', ro.data > app_rota._hoje(), 'motorista', coalesce(mot, ro.motorista), 'motorista_app', mot is not null, 'placa', ro.placa,
    'msgs', app_rota._chat_json(ro.id), 'respostas', (select app_rota._resp_med(respostas) from app_rota.profissionais where id = pid));
end $function$;

CREATE OR REPLACE FUNCTION public.app_minhas_rotas(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao_ler(p_token); r json;
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  update app_rota.rotas set visto_em = now() where profissional_id = pid and visto_em is null and not exists (select 1 from app_rota.sessoes x where x.token = app_rota._token_hash(p_token) and x.leitura) and data >= current_date - 1;
  select coalesce(json_agg(x order by x.data), '[]'::json) into r from (
    select ro.id, ro.data, ro.placa, ro.motorista, ro.especialidade, ro.print, ro.pacientes, ro.confirmado_em, ro.atualizado_em,
      to_char(ro.prev_inicio,'HH24:MI') prev_inicio,
      case when ro.data = (now() at time zone 'America/Sao_Paulo')::date and ro.motorista is not null then
        coalesce((select m.celular from app_rota.motoristas m where m.ativo and app_rota._nome_casa(m.nome, ro.motorista) order by m.id desc limit 1), ro.mot_fone) end mot_fone, ro.sr_inicio, (ro.cd_lat is not null) tem_cd,
      case when (ro.mot_ativo_em at time zone 'America/Sao_Paulo')::date = ro.data then ro.mot_ativo_em end mot_ativo_em,
      (select round(avg(extract(epoch from ((t.inicio at time zone 'America/Sao_Paulo') - (t.dia + t.prev_inicio))) / 60))::int
         from app_rota.terc_rotas t where t.motorista = ro.motorista and t.inicio is not null and t.prev_inicio is not null
           and t.dia between ro.data - 30 and ro.data - 1
           and abs(extract(epoch from ((t.inicio at time zone 'America/Sao_Paulo') - (t.dia + t.prev_inicio)))) < 3*3600) atraso_medio,
      (select count(*) from app_rota.terc_rotas t where t.motorista = ro.motorista and t.inicio is not null and t.prev_inicio is not null and t.dia between ro.data - 30 and ro.data - 1) hist_n,
      (select coalesce(json_agg(json_build_object('id', s.id, 'ordem', s.paciente_ordem, 'paciente', s.paciente, 'tipo', s.tipo,
          'de', to_char(s.horario_de,'HH24:MI'), 'ate', to_char(s.horario_ate,'HH24:MI'), 'motivo', s.motivo, 'status', s.status,
          'resposta', s.resposta, 'criado_em', s.criado_em, 'respondido_em', s.respondido_em, 'justificativa', s.justificativa, 'questionado_em', s.questionado_em) order by s.criado_em desc), '[]'::json)
        from app_rota.solicitacoes s where s.rota_id = ro.id) as pedidos
    from app_rota.rotas ro where ro.profissional_id = pid and ro.data >= current_date - 1
  ) x;
  return json_build_object('ok', true, 'nome', (select nome from app_rota.profissionais where id = pid), 'rotas', r);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_ver_como(p_token text, p_prof bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare eid bigint := app_rota._sessao_log(p_token); t text; nm text;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select nome into nm from app_rota.profissionais where id = p_prof and ativo;
  if nm is null then return json_build_object('ok', false, 'erro', 'Profissional não encontrado ou inativo.'); end if;
  delete from app_rota.sessoes where leitura and expira_em < now();
  t := encode(gen_random_bytes(24), 'hex');
  insert into app_rota.sessoes (token, profissional_id, leitura, equipe_id, expira_em) values (app_rota._token_hash(t), p_prof, true, eid, now() + interval '30 minutes');
  insert into app_rota.visualizacoes (equipe_id, profissional_id) values (eid, p_prof);
  return json_build_object('ok', true, 'token', t, 'nome', nm);
end $function$;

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

CREATE OR REPLACE FUNCTION app_rota._mot_leitura(p_token text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
  select coalesce((select s.leitura from app_rota.mot_sessoes s where s.token = app_rota._token_hash(p_token)), false) $function$;

CREATE OR REPLACE FUNCTION public.mot_sair(p_token text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'app_rota'
AS $function$
  delete from app_rota.mot_sessoes where token = app_rota._token_hash(p_token) $function$;

CREATE OR REPLACE FUNCTION public.mot_trocar_pin(p_token text, p_atual text, p_novo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'extensions', 'public'
AS $function$
declare m app_rota.mot_app; n text := coalesce(p_novo,'');
begin
  select a.* into m from app_rota.mot_sessoes s join app_rota.mot_app a on a.id = s.motorista_id where s.token = app_rota._token_hash(p_token) and s.expira_em > now() and a.ativo;
  if not found then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if m.pin_hash <> crypt(coalesce(p_atual,''), m.pin_hash) then return json_build_object('ok', false, 'erro', 'O PIN atual não confere.'); end if;
  if n !~ '^\d{4,6}$' then return json_build_object('ok', false, 'erro', 'O novo PIN precisa ter de 4 a 6 números.'); end if;
  if m.pin_hash = crypt(n, m.pin_hash) then return json_build_object('ok', false, 'erro', 'O novo PIN precisa ser diferente do atual.'); end if;
  if n ~ '^(\d)\1+$' or '0123456789' like '%'||n||'%' or '9876543210' like '%'||n||'%' then
    return json_build_object('ok', false, 'erro', 'Escolha um PIN menos óbvio (sem números repetidos ou em sequência).'); end if;
  update app_rota.mot_app set pin_hash = crypt(n, gen_salt('bf')), trocar_pin = false, falhas = 0, bloqueado_ate = null where id = m.id;
  return json_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_ver_motorista(p_token text, p_mot bigint)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public', 'extensions'
AS $function$
declare eid bigint := app_rota._sessao_log(p_token); t text; nm text;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select nome into nm from app_rota.mot_app where id = p_mot and ativo;
  if nm is null then return json_build_object('ok', false, 'erro', 'Motorista não encontrado ou sem acesso.'); end if;
  delete from app_rota.mot_sessoes where leitura and expira_em < now();
  t := encode(extensions.gen_random_bytes(24), 'hex');
  insert into app_rota.mot_sessoes (token, motorista_id, leitura, equipe_id, expira_em) values (app_rota._token_hash(t), p_mot, true, eid, now() + interval '30 minutes');
  return json_build_object('ok', true, 'token', t, 'nome', nm);
end $function$;

commit;

-- Conferência (as duas devem dar 0):
--   select count(*) from app_rota.sessoes where length(token) <> 64;
--   select count(*) from app_rota.mot_sessoes where length(token) <> 64;

-- Para desfazer: portal-sessao-hash-2026-12-28-desfazer.sql (encerra as sessões de profissionais e motoristas).
