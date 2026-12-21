-- minharota · Retirada de paciente da rota — RASCUNHO, NÃO EXECUTAR.
-- Preparado em 21/12/2026 para o preview da retirada. Executar só com
-- o "pode subir" de Lucas, junto do deploy da função retirada-rota e
-- depois da prova do DELETE em visita fictícia.
--
-- Desenho:
--  * retirada_historico: registro permanente (quem, quando, motivo,
--    rota, posição). Nunca guarda endereço/telefone do paciente.
--  * retirada_copia: cópia mínima para desfazer no mesmo dia;
--    expira no fim do dia e é apagada pela limpeza; fica só o
--    histórico.
--  * retirada_avisos: popup "entendi" pendente para profissional e
--    motorista (o envio push reaproveita o mecanismo da etapa 3;
--    esta tabela é a fila/registro, não um segundo sistema).
--  * Tabelas nascem fechadas: RLS ligada, nenhuma policy, grants
--    revogados de anon/authenticated/public. Só service_role, via
--    funções srv_* abaixo (security definer, search_path fixo).

create table if not exists public.retirada_historico (
  id bigint generated always as identity primary key,
  visita_id bigint not null,
  rota_id text,
  data_rota date,
  paciente text not null default '',
  posicao int,
  horario text,
  motivo text not null check (motivo in ('internado','familia_pediu','obito','alta','outro')),
  detalhe text not null default '',
  origem text not null check (origem in ('solicitacao','roteador','roteirizador')),
  solicitacao_id text,
  retirado_por text not null default '',
  retirado_em timestamptz not null default now(),
  status text not null default 'registrada'
    check (status in ('registrada','excluida','pendencia_renumerar','pendencia_republicar',
                      'pendencia_popup','concluida','desfeita','falhou')),
  detalhe_status text not null default ''
);

create table if not exists public.retirada_copia (
  retirada_id bigint primary key references public.retirada_historico(id),
  copia jsonb not null,
  expira_em timestamptz not null,
  criada_em timestamptz not null default now()
);

create table if not exists public.retirada_avisos (
  id bigint generated always as identity primary key,
  retirada_id bigint not null references public.retirada_historico(id),
  destinatario_tipo text not null check (destinatario_tipo in ('profissional','motorista')),
  destinatario_id text not null default '',
  texto text not null,
  criado_em timestamptz not null default now(),
  confirmado_em timestamptz
);

alter table public.retirada_historico enable row level security;
alter table public.retirada_copia enable row level security;
alter table public.retirada_avisos enable row level security;
revoke all on public.retirada_historico, public.retirada_copia, public.retirada_avisos
  from public, anon, authenticated;

-- Registrar antes de excluir: se isto falhar, a função para e nada
-- é excluído (sem histórico/cópia não há exclusão).
create or replace function public.srv_retirada_registrar(p_dados jsonb)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare v_id bigint;
begin
  insert into public.retirada_historico
    (visita_id, rota_id, data_rota, paciente, posicao, horario, motivo,
     detalhe, origem, solicitacao_id, retirado_por)
  values
    ((p_dados->>'visita_id')::bigint, p_dados->>'rota_id',
     nullif(p_dados->>'data_rota','')::date, coalesce(p_dados->>'paciente',''),
     nullif(p_dados->>'posicao','')::int, p_dados->>'horario',
     p_dados->>'motivo', coalesce(p_dados->>'detalhe',''),
     p_dados->>'origem', p_dados->>'solicitacao_id',
     coalesce(p_dados->>'retirado_por',''))
  returning id into v_id;
  insert into public.retirada_copia (retirada_id, copia, expira_em)
  values (v_id, p_dados->'copia', (p_dados->>'expira_em')::timestamptz);
  return v_id;
end $$;

create or replace function public.srv_retirada_marcar(p_id bigint, p_status text, p_detalhe text default '')
returns void
language sql security definer set search_path = public
as $$
  update public.retirada_historico
     set status = p_status, detalhe_status = coalesce(p_detalhe,'')
   where id = p_id;
$$;

create or replace function public.srv_retirada_obter(p_id bigint)
returns jsonb
language sql security definer set search_path = public
as $$
  select jsonb_build_object(
    'id', h.id, 'visita_id', h.visita_id, 'rota_id', h.rota_id,
    'data_rota', h.data_rota, 'paciente', h.paciente, 'posicao', h.posicao,
    'horario', h.horario, 'motivo', h.motivo, 'status', h.status,
    'copia', c.copia, 'expira_em', c.expira_em)
  from public.retirada_historico h
  left join public.retirada_copia c on c.retirada_id = h.id
  where h.id = p_id;
$$;

create or replace function public.srv_retirada_aviso(p_id bigint, p_tipo text, p_dest text, p_texto text)
returns bigint
language sql security definer set search_path = public
as $$
  insert into public.retirada_avisos (retirada_id, destinatario_tipo, destinatario_id, texto)
  values (p_id, p_tipo, coalesce(p_dest,''), p_texto)
  returning id;
$$;

-- Limpeza das cópias vencidas (rodar no fim do dia / agendar depois):
-- apaga a cópia, mantém o histórico.
create or replace function public.srv_retirada_limpar_copias()
returns int
language plpgsql security definer set search_path = public
as $$
declare v_n int;
begin
  delete from public.retirada_copia where expira_em < now();
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.srv_retirada_registrar(jsonb),
  public.srv_retirada_marcar(bigint, text, text),
  public.srv_retirada_obter(bigint),
  public.srv_retirada_aviso(bigint, text, text, text),
  public.srv_retirada_limpar_copias()
  from public, anon, authenticated;
grant execute on function public.srv_retirada_registrar(jsonb),
  public.srv_retirada_marcar(bigint, text, text),
  public.srv_retirada_obter(bigint),
  public.srv_retirada_aviso(bigint, text, text, text),
  public.srv_retirada_limpar_copias()
  to service_role;
