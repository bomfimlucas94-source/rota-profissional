-- Minha Rota · Etapa 3 — solicitações unificadas + bate rota em lote.
--
-- ⚠️ NÃO EXECUTADO. Este arquivo é a proposta de banco da etapa 3 para
-- revisão (Lucas/DBA) antes de rodar no SQL Editor do Supabase. Nada
-- aqui foi aplicado no servidor. Rodar só depois de conferir os nomes
-- reais das colunas de app_rota.solicitacoes e os perfis de
-- app_rota._sessao_perfil (aqui assumidos: 'logistica', 'adm_medico',
-- 'adm_enfermagem', como o front da Central já usa) e junto com a
-- etapa 0 (grants/RLS) aprovada.
--
-- Regra central gravada no banco: aprovação ≠ envio. A fila
-- 'aguardando_envio' só sai para 'enviada' pela função de serviço
-- eq_etapa3_envio_resultado (só service_role, chamada pela edge
-- function depois da resposta REAL da API). Erro de envio mantém o
-- item na fila com envio_erro visível e conta a tentativa.
-- Para desfazer: drop das funções eq_etapa3_*/app_etapa3_* abaixo,
-- drop table app_rota.bate_rota_rotas, app_rota.bate_rota_pacotes,
-- app_rota.avisos_visualizacao e das colunas etapa3_* de solicitacoes.

-- ===== 1. Fila unificada sobre a tabela que já existe =====
alter table app_rota.solicitacoes
  add column if not exists fila_status text not null default 'aguardando_administrativo'
    check (fila_status in ('aguardando_administrativo','aguardando_logistica',
                           'aguardando_envio','enviada','recusada')),
  add column if not exists recusa_motivo text,
  add column if not exists decidido_por text,
  add column if not exists decidido_em timestamptz,
  add column if not exists envio_erro text,
  add column if not exists envio_tentativas integer not null default 0,
  add column if not exists enviado_em timestamptz;
-- ATENÇÃO na migração: pedidos antigos já respondidos pelo fluxo atual
-- (status/resp_status) precisam de backfill de fila_status conferido
-- caso a caso antes de a tela nova assumir; o default acima vale para
-- pedido novo (profissional pede no app -> aguardando administrativo).

create index if not exists solicitacoes_fila_idx
  on app_rota.solicitacoes (fila_status, data_rota);

-- ===== 2. Bate rota em lote =====
create table if not exists app_rota.bate_rota_pacotes (
  id bigint generated always as identity primary key,
  data_rota date not null,
  equipe text not null check (equipe in ('medica','enfermagem')),
  fase text not null default 'montando'
    check (fase in ('montando','conferindo','devolvido')),
  reconferencia_de bigint references app_rota.bate_rota_pacotes(id),
  criado_por text, criado_em timestamptz not null default now(),
  devolvido_por text, devolvido_em timestamptz
);
create table if not exists app_rota.bate_rota_rotas (
  id bigint generated always as identity primary key,
  pacote_id bigint not null references app_rota.bate_rota_pacotes(id),
  profissional text not null,
  rota_ref text,                -- id/veículo da rota no sistema de bastidor
  visitas integer not null default 0,
  resultado text check (resultado in ('ok','divergencia')),
  divergencia_nota text,        -- apontada na conferência, nunca corrigida ali
  enviada_ao_app_em timestamptz,
  check (resultado is distinct from 'divergencia'
         or coalesce(trim(divergencia_nota),'') <> '')
);
alter table app_rota.bate_rota_pacotes enable row level security;
alter table app_rota.bate_rota_rotas enable row level security;
-- sem policy: só as funções SECURITY DEFINER abaixo leem e gravam.

-- ===== 3. Confirmações de visualização do popup ("entendi") =====
create table if not exists app_rota.avisos_visualizacao (
  id bigint generated always as identity primary key,
  profissional text not null,
  tipo text not null,           -- nova_visita | mudanca_rota | aviso
  paciente text,
  enviado_em timestamptz not null default now(),
  confirmado_em timestamptz,    -- hora real do clique em "Entendi"
  check (confirmado_em is null or confirmado_em >= enviado_em)
);
alter table app_rota.avisos_visualizacao enable row level security;

-- ===== 4. RPCs da Central (sessão eq_*, como o resto do repo) =====
-- Listar filas: administrativo só enxerga a própria equipe (o banco
-- trava, não só a tela). Agrupamento dia/profissional é da tela.
create or replace function public.eq_etapa3_filas(p_token text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token);
        perfil text := app_rota._sessao_perfil(p_token);
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  return json_build_object('ok', true, 'itens', coalesce((
    select json_agg(json_build_object(
      'id', s.id, 'data_rota', s.data_rota, 'profissional', s.profissional,
      'especialidade', s.especialidade, 'paciente', s.paciente, 'tipo', s.tipo,
      'motivo', s.motivo, 'fila', s.fila_status, 'recusa_motivo', s.recusa_motivo,
      'envio_erro', s.envio_erro, 'envio_tentativas', s.envio_tentativas)
      order by s.data_rota, s.profissional, s.id)
    from app_rota.solicitacoes s
    where perfil = 'logistica'
       or (perfil = 'adm_enfermagem' and s.especialidade ilike '%enferm%')
       or (perfil = 'adm_medico' and s.especialidade not ilike '%enferm%')
  ), '[]'::json));
end $f$;

-- Decidir: administrativo pré-aprova (só a própria equipe) -> Logística;
-- Logística aprova -> 'aguardando_envio' (NÃO envia, NÃO aplica);
-- recusa exige motivo em qualquer fila (volta no app do profissional).
create or replace function public.eq_etapa3_decidir(p_token text, p_id bigint, p_acao text, p_motivo text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token);
        perfil text := app_rota._sessao_perfil(p_token);
        quem text; s app_rota.solicitacoes;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if p_acao not in ('aprovar','recusar') then
    return json_build_object('ok', false, 'erro', 'Ação inválida.'); end if;
  if p_acao = 'recusar' and coalesce(trim(p_motivo),'') = '' then
    return json_build_object('ok', false, 'erro',
      'Escreva o motivo da recusa: ele volta no app do profissional.'); end if;
  select * into s from app_rota.solicitacoes where id = p_id for update;
  if not found then return json_build_object('ok', false, 'erro', 'Solicitação não encontrada.'); end if;
  if s.fila_status = 'aguardando_administrativo' then
    if perfil = 'adm_enfermagem' and s.especialidade not ilike '%enferm%' then
      return json_build_object('ok', false, 'erro', 'Esta fila não é da sua equipe.'); end if;
    if perfil = 'adm_medico' and s.especialidade ilike '%enferm%' then
      return json_build_object('ok', false, 'erro', 'Esta fila não é da sua equipe.'); end if;
    if perfil not in ('adm_medico','adm_enfermagem') then
      return json_build_object('ok', false, 'erro', 'Pré-aprovação é do administrativo da equipe.'); end if;
  elsif s.fila_status = 'aguardando_logistica' then
    if perfil <> 'logistica' then
      return json_build_object('ok', false, 'erro', 'Esta fila é da Logística.'); end if;
  else
    return json_build_object('ok', false, 'erro',
      'Item já decidido: na fila de envio só o botão Enviar age.'); end if;
  select nome into quem from app_rota.equipe where id = eid;
  update app_rota.solicitacoes set
    fila_status = case when p_acao = 'recusar' then 'recusada'
                       when s.fila_status = 'aguardando_administrativo' then 'aguardando_logistica'
                       else 'aguardando_envio' end,
    recusa_motivo = case when p_acao = 'recusar' then left(trim(p_motivo), 500) else recusa_motivo end,
    decidido_por = quem, decidido_em = now()
  where id = p_id;
  return json_build_object('ok', true);
end $f$;

-- Resultado do envio: SÓ o serviço (edge function, depois da resposta
-- real da API). Sem grant para anon/authenticated de propósito.
create or replace function public.eq_etapa3_envio_resultado(p_id bigint, p_ok boolean, p_erro text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
begin
  update app_rota.solicitacoes set
    fila_status = case when p_ok then 'enviada' else 'aguardando_envio' end,
    envio_erro = case when p_ok then null else left(coalesce(p_erro,'Falha no envio.'), 500) end,
    envio_tentativas = envio_tentativas + 1,
    enviado_em = case when p_ok then now() else enviado_em end
  where id = p_id and fila_status = 'aguardando_envio';
  if not found then
    return json_build_object('ok', false, 'erro', 'Item não está aguardando envio.'); end if;
  return json_build_object('ok', true);
end $f$;
revoke all on function public.eq_etapa3_envio_resultado(bigint, boolean, text) from public, anon, authenticated;
grant execute on function public.eq_etapa3_envio_resultado(bigint, boolean, text) to service_role;

-- Bate rota: devolver só com tudo conferido; rota ao app só com OK.
create or replace function public.eq_etapa3_bate_rota_devolver(p_token text, p_pacote bigint)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token);
        perfil text := app_rota._sessao_perfil(p_token); quem text; faltam integer;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if perfil not in ('adm_medico','adm_enfermagem') then
    return json_build_object('ok', false, 'erro', 'Quem devolve a conferência é o administrativo da equipe.'); end if;
  select count(*) into faltam from app_rota.bate_rota_rotas
   where pacote_id = p_pacote and resultado is null;
  if faltam > 0 then
    return json_build_object('ok', false, 'erro',
      'Faltam ' || faltam || ' rota(s) para conferir: a devolução é completa, de uma vez.'); end if;
  select nome into quem from app_rota.equipe where id = eid;
  update app_rota.bate_rota_pacotes
     set fase = 'devolvido', devolvido_por = quem, devolvido_em = now()
   where id = p_pacote and fase = 'conferindo';
  if not found then
    return json_build_object('ok', false, 'erro', 'Pacote não está em conferência.'); end if;
  return json_build_object('ok', true);
end $f$;

-- Confirmação do "entendi" vinda do app do profissional.
-- (Motorista/terceirizado: confirmar a função de sessão deles e criar a
-- variante mot_etapa3_confirmar no mesmo padrão antes de ligar.)
create or replace function public.app_etapa3_confirmar(p_token text, p_aviso bigint)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare pid bigint := app_rota._sessao(p_token);
begin
  if pid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  update app_rota.avisos_visualizacao set confirmado_em = now()
   where id = p_aviso and confirmado_em is null;
  return json_build_object('ok', true, 'confirmado_em', now());
end $f$;

grant execute on function public.eq_etapa3_filas(text) to anon, authenticated;
grant execute on function public.eq_etapa3_decidir(text, bigint, text, text) to anon, authenticated;
grant execute on function public.eq_etapa3_bate_rota_devolver(text, bigint) to anon, authenticated;
grant execute on function public.app_etapa3_confirmar(text, bigint) to anon, authenticated;
