-- Minha Rota · pontos de partida do Roteador (casa do médico e base da enfermagem).
-- Rode tudo de uma vez no SQL Editor do Supabase (projeto entregas-programadas). Pode rodar mais de uma vez.
-- Para desfazer: drop function public.eq_bases(text); drop function public.eq_base_salvar(text,text,text,double precision,double precision); drop table app_rota.bases;

create table if not exists app_rota.bases (
  chave text primary key,            -- 'enf' (base da enfermagem) ou 'prof:<nome normalizado do médico>'
  endereco text not null default '',
  lat double precision not null,
  lng double precision not null,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
alter table app_rota.bases enable row level security;   -- sem policy: só as funções abaixo (SECURITY DEFINER) leem e gravam

create or replace function public.eq_bases(p_token text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token);
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  return json_build_object('ok', true, 'bases', coalesce((select json_agg(json_build_object('chave', chave, 'txt', endereco, 'lat', lat, 'lng', lng)) from app_rota.bases), '[]'::json));
end $f$;

create or replace function public.eq_base_salvar(p_token text, p_chave text, p_endereco text, p_lat double precision, p_lng double precision)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token); quem text;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if p_chave is null or not (p_chave = 'enf' or p_chave ~ '^prof:.{2,80}$') then return json_build_object('ok', false, 'erro', 'Chave inválida.'); end if;
  if p_lat is null or p_lng is null or p_lat not between -24.5 and -20.5 or p_lng not between -45 and -40 then
    return json_build_object('ok', false, 'erro', 'Coordenadas fora da região atendida.'); end if;
  select nome into quem from app_rota.equipe where id = eid;
  insert into app_rota.bases (chave, endereco, lat, lng, atualizado_em, atualizado_por)
  values (p_chave, left(coalesce(p_endereco,''), 200), p_lat, p_lng, now(), quem)
  on conflict (chave) do update set endereco = excluded.endereco, lat = excluded.lat, lng = excluded.lng, atualizado_em = now(), atualizado_por = excluded.atualizado_por;
  return json_build_object('ok', true);
end $f$;

grant execute on function public.eq_bases(text) to anon, authenticated;
grant execute on function public.eq_base_salvar(text, text, text, double precision, double precision) to anon, authenticated;
