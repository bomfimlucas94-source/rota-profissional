-- Minha Rota · prazo dos pedidos (15h do dia anterior), motivo só por lista e barreira de listas no canal.
-- Rode tudo de uma vez no SQL Editor do Supabase (projeto entregas-programadas).
-- Para desfazer: rode o arquivo backup-funcoes-antes-2026-12-07.sql.

-- 1) Pedido de necessidade do paciente ---------------------------------------------------------
CREATE OR REPLACE FUNCTION public.app_pedir(p_token text, p_rota bigint, p_ordem integer, p_tipo text, p_de text, p_ate text, p_motivo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao(p_token); ro app_rota.rotas; pac jsonb; nid bigint;
        motivos text[] := array[
          'Tratamento com horário marcado (ex.: diálise, quimioterapia)',
          'Procedimento ou curativo com horário definido',
          'Medicação com horário definido',
          'Jejum ou coleta de exame',
          'Paciente só pode ser atendido em parte do dia',
          'Acompanhante ou cuidador disponível só em certo horário',
          'Área de risco',
          'Paciente vai à escola pela manhã/tarde',
          'Terapia externa',
          'Outro motivo clínico'];
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select * into ro from app_rota.rotas where id = p_rota and profissional_id = pid;
  if not found then return json_build_object('ok', false, 'erro', 'Rota não encontrada.'); end if;
  -- prazo: até as 15h (Brasília) do dia anterior à rota
  if (now() at time zone 'America/Sao_Paulo') >= ((ro.data::date - 1)::timestamp + interval '15 hours') then
    return json_build_object('ok', false, 'erro', 'O prazo de pedidos para esta rota encerrou (era até as 15h do dia anterior).'); end if;
  if p_tipo not in ('horario_fixo','nao_antes','nao_atender') then
    return json_build_object('ok', false, 'erro', 'Tipo de pedido inválido.'); end if;
  if not (coalesce(p_motivo,'') = any(motivos)) then
    return json_build_object('ok', false, 'erro', 'Escolha o motivo na lista.'); end if;
  select e into pac from jsonb_array_elements(ro.pacientes) e where (e->>'ordem')::int = p_ordem limit 1;
  if pac is null then return json_build_object('ok', false, 'erro', 'Paciente não encontrado na rota.'); end if;
  insert into app_rota.solicitacoes (data_rota, placa, profissional, especialidade, paciente, bairro, tipo, horario_de, horario_ate, motivo, rota_id, paciente_ordem)
  values (ro.data, ro.placa, ro.profissional, ro.especialidade, pac->>'nome', pac->>'bairro', p_tipo,
    nullif(p_de,'')::time, nullif(p_ate,'')::time, p_motivo, ro.id, p_ordem)
  returning id into nid;
  return json_build_object('ok', true, 'id', nid);
end $function$;

-- 2) Resposta à pergunta da logística: só motivo da lista -----------------------------------------
CREATE OR REPLACE FUNCTION public.app_justificar(p_token text, p_id bigint, p_texto text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao(p_token); t text := trim(coalesce(p_texto,''));
        motivos text[] := array[
          'Tratamento com horário marcado (ex.: diálise, quimioterapia)',
          'Procedimento ou curativo com horário definido',
          'Medicação com horário definido',
          'Jejum ou coleta de exame',
          'Paciente só pode ser atendido em parte do dia',
          'Acompanhante ou cuidador disponível só em certo horário',
          'Área de risco',
          'Paciente vai à escola pela manhã/tarde',
          'Terapia externa',
          'Outro motivo clínico'];
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if not (t = any(motivos)) then return json_build_object('ok', false, 'erro', 'Escolha o motivo na lista.'); end if;
  update app_rota.solicitacoes s set justificativa = t, justificado_em = now(), status = 'pendente', notificado_em = null
   where s.id = p_id and s.status = 'questionada'
     and exists (select 1 from app_rota.rotas ro where ro.id = s.rota_id and ro.profissional_id = pid);
  if not found then return json_build_object('ok', false, 'erro', 'Pedido não encontrado ou já respondido.'); end if;
  return json_build_object('ok', true);
end $function$;

-- 3) Canal com a logística: mensagem curta e sem cara de lista de pacientes ----------------------
CREATE OR REPLACE FUNCTION public.app_canal_enviar(p_token text, p_texto text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao(p_token); t text := trim(coalesce(p_texto,'')); nm text; nid bigint;
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if t = '' then return json_build_object('ok', false, 'erro', 'Escreva a mensagem.'); end if;
  if length(t) > 200
     or (length(t) - length(regexp_replace(t, '[,;/\n]', '', 'g'))) >= 3
     or (select count(*) from regexp_matches(t, '(^|\s)\d{1,2}\s*[-.)º°]', 'g')) >= 2
     or (select count(*) from regexp_matches(t, '[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-zçãõáéíóúâêô]{2,}', 'g')) >= 6 then
    return json_build_object('ok', false, 'erro', 'Não envie listas de pacientes por aqui. Use "Indicar necessidade do paciente" na rota, até as 15h do dia anterior.');
  end if;
  select nome into nm from app_rota.profissionais where id = pid;
  insert into app_rota.canal_msgs(tipo, uid, de, autor, autor_id, texto) values ('profissional', pid, 'usuario', nm, pid, t) returning id into nid;
  insert into app_rota.canal_lido(tipo, uid, lido_usuario) values ('profissional', pid, now()) on conflict (tipo, uid) do update set lido_usuario = now();
  return json_build_object('ok', true, 'id', nid, 'msgs', app_rota._canal_json('profissional', pid));
end $function$;
