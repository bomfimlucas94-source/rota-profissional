-- Minha Rota · duração real das visitas (mediana por paciente, calculada a partir de chegada e baixa no SimpliRoute).
-- Rode tudo de uma vez no SQL Editor do Supabase (projeto entregas-programadas). Pode rodar mais de uma vez.
-- Substitui a função eq_duracoes do arquivo anterior. Para desfazer: drop function public.eq_duracoes_gravar(text, jsonb); drop table app_rota.duracoes;

create table if not exists app_rota.duracoes (
  titulo text primary key,          -- nome do paciente como aparece na visita
  med numeric not null,             -- mediana em minutos entre chegada (check-in) e baixa (check-out)
  n integer not null,               -- quantas visitas entraram na conta
  atualizado_em timestamptz not null default now()
);
alter table app_rota.duracoes enable row level security;   -- sem policy: só as funções abaixo leem e gravam

create or replace function public.eq_duracoes(p_token text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token);
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  return json_build_object('ok', true,
    'itens', coalesce((select json_agg(json_build_object('titulo', titulo, 'med', med, 'n', n)) from app_rota.duracoes), '[]'::json),
    'atualizado_em', (select max(atualizado_em) from app_rota.duracoes));
end $f$;

create or replace function public.eq_duracoes_gravar(p_token text, p_itens jsonb)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token); n integer := 0;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if jsonb_typeof(p_itens) <> 'array' then return json_build_object('ok', false, 'erro', 'Formato inválido.'); end if;
  insert into app_rota.duracoes (titulo, med, n, atualizado_em)
  select left(x->>'titulo', 200), (x->>'med')::numeric, (x->>'n')::int, now()
  from jsonb_array_elements(p_itens) x
  where (x->>'med')::numeric between 3 and 180 and (x->>'n')::int >= 2 and coalesce(x->>'titulo','') <> ''
  on conflict (titulo) do update set med = excluded.med, n = excluded.n, atualizado_em = now();
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'gravados', n);
end $f$;

grant execute on function public.eq_duracoes(text) to anon, authenticated;
grant execute on function public.eq_duracoes_gravar(text, jsonb) to anon, authenticated;
