-- Cópia das funções ANTES da mudança de prazo/motivos (para voltar atrás, rode este arquivo no SQL Editor).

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
  select nome into nm from app_rota.profissionais where id = pid;
  insert into app_rota.canal_msgs(tipo, uid, de, autor, autor_id, texto) values ('profissional', pid, 'usuario', nm, pid, left(t, 800)) returning id into nid;
  insert into app_rota.canal_lido(tipo, uid, lido_usuario) values ('profissional', pid, now()) on conflict (tipo, uid) do update set lido_usuario = now();
  return json_build_object('ok', true, 'id', nid, 'msgs', app_rota._canal_json('profissional', pid));
end $function$;

CREATE OR REPLACE FUNCTION public.app_justificar(p_token text, p_id bigint, p_texto text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao(p_token); t text := trim(coalesce(p_texto,''));
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if length(t) < 5 then return json_build_object('ok', false, 'erro', 'Escreva a justificativa.'); end if;
  update app_rota.solicitacoes s set justificativa = left(t, 500), justificado_em = now(), status = 'pendente', notificado_em = null
   where s.id = p_id and s.status = 'questionada'
     and exists (select 1 from app_rota.rotas ro where ro.id = s.rota_id and ro.profissional_id = pid);
  if not found then return json_build_object('ok', false, 'erro', 'Pedido não encontrado ou já respondido.'); end if;
  return json_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.app_pedir(p_token text, p_rota bigint, p_ordem integer, p_tipo text, p_de text, p_ate text, p_motivo text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare pid bigint := app_rota._sessao(p_token); ro app_rota.rotas; pac jsonb; nid bigint;
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select * into ro from app_rota.rotas where id = p_rota and profissional_id = pid;
  if not found then return json_build_object('ok', false, 'erro', 'Rota não encontrada.'); end if;
  if p_tipo not in ('horario_fixo','nao_antes','trocar_ordem','nao_atender','observacao') then
    return json_build_object('ok', false, 'erro', 'Tipo de pedido inválido.'); end if;
  select e into pac from jsonb_array_elements(ro.pacientes) e where (e->>'ordem')::int = p_ordem limit 1;
  if pac is null then return json_build_object('ok', false, 'erro', 'Paciente não encontrado na rota.'); end if;
  insert into app_rota.solicitacoes (data_rota, placa, profissional, especialidade, paciente, bairro, tipo, horario_de, horario_ate, motivo, rota_id, paciente_ordem)
  values (ro.data, ro.placa, ro.profissional, ro.especialidade, pac->>'nome', pac->>'bairro', p_tipo,
    nullif(p_de,'')::time, nullif(p_ate,'')::time, left(coalesce(p_motivo,''), 500), ro.id, p_ordem)
  returning id into nid;
  return json_build_object('ok', true, 'id', nid);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_janela_salvar(p_token text, p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare eid bigint := app_rota._sessao_eq(p_token); ar text := app_rota._area_perfil(app_rota._sessao_perfil(p_token));
        quem text; r app_rota.janelas_pacientes; novo app_rota.janelas_pacientes; d time; a time; idc text; eq text;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select nome into quem from app_rota.equipe where id = eid;
  begin
    d := nullif(p->>'de','')::time; a := nullif(p->>'ate','')::time;
  exception when others then return json_build_object('ok', false, 'erro', 'Horário inválido. Use o formato 08:00.');
  end;
  eq := coalesce(ar, nullif(p->>'equipe',''), 'medica');
  if eq not in ('medica','enfermagem') then return json_build_object('ok', false, 'erro', 'Equipe inválida.'); end if;
  idc := nullif(regexp_replace(coalesce(p->>'id_consulta',''), '\D', '', 'g'), '');
  if idc is not null and exists (select 1 from app_rota.janelas_pacientes where id_consulta = idc and id is distinct from nullif(p->>'id','')::bigint) then
    return json_build_object('ok', false, 'erro', 'Esse ID de consulta já está em outro cadastro.');
  end if;
  begin
    if nullif(p->>'id','') is null then
      insert into app_rota.janelas_pacientes(equipe, paciente, id_consulta, janela_de, janela_ate, observacao, origem, criado_por, atualizado_por)
      values (eq, coalesce(p->>'paciente',''), idc, d, a, p->>'observacao', 'central', quem, quem) returning * into novo;
    else
      select * into r from app_rota.janelas_pacientes where id = (p->>'id')::bigint for update;
      if r.id is null or (ar is not null and r.equipe <> ar) then return json_build_object('ok', false, 'erro', 'Cadastro não encontrado. Atualize a tela.'); end if;
      update app_rota.janelas_pacientes set paciente = coalesce(p->>'paciente', paciente), id_consulta = idc, janela_de = d, janela_ate = a,
             observacao = p->>'observacao', ativo = coalesce((p->>'ativo')::boolean, ativo), atualizado_por = quem
       where id = r.id returning * into novo;
    end if;
  exception when raise_exception then return json_build_object('ok', false, 'erro', sqlerrm);
  end;
  return json_build_object('ok', true, 'id', novo.id);
end $function$;

CREATE OR REPLACE FUNCTION public.eq_janelas(p_token text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
declare eid bigint := app_rota._sessao_eq(p_token); ar text := app_rota._area_perfil(app_rota._sessao_perfil(p_token));
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  return json_build_object('ok', true, 'itens', (select coalesce(json_agg(json_build_object(
      'id', j.id, 'equipe', j.equipe, 'paciente', j.paciente, 'id_consulta', j.id_consulta, 'de', to_char(j.janela_de,'HH24:MI'), 'ate', to_char(j.janela_ate,'HH24:MI'),
      'ativo', j.ativo, 'observacao', j.observacao, 'origem', j.origem, 'criado_em', j.criado_em, 'atualizado_em', j.atualizado_em, 'atualizado_por', j.atualizado_por)
      order by j.paciente_norm, j.janela_de nulls last, j.id), '[]'::json) from app_rota.janelas_pacientes j where ar is null or j.equipe = ar));
end $function$;
