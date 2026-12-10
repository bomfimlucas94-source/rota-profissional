-- Minha Rota · prioridade de manutenção por item (Urgente / Alta) na Central > Frota > Manutenção.
-- Rode tudo de uma vez no SQL Editor do Supabase (projeto entregas-programadas). Pode rodar mais de uma vez.
-- Para desfazer: drop function public.eq_manut_prio(text); drop function public.eq_manut_prio_salvar(text,text,text,text); drop table app_rota.manut_prio;

create table if not exists app_rota.manut_prio (
  placa text not null,
  defeito text not null,                       -- id do item de inspeção (o mesmo usado em Manutenção)
  prio text not null check (prio in ('alta','urgente')),
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  primary key (placa, defeito)
);
alter table app_rota.manut_prio enable row level security;   -- sem policy: só as funções abaixo (SECURITY DEFINER) leem e gravam

create or replace function public.eq_manut_prio(p_token text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token);
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  return json_build_object('ok', true, 'itens', coalesce((select json_agg(json_build_object('placa', placa, 'defeito', defeito, 'prio', prio)) from app_rota.manut_prio), '[]'::json));
end $f$;

create or replace function public.eq_manut_prio_salvar(p_token text, p_placa text, p_defeito text, p_prio text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token); quem text;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  if coalesce(p_placa,'') = '' or coalesce(p_defeito,'') = '' then return json_build_object('ok', false, 'erro', 'Item inválido.'); end if;
  if coalesce(p_prio,'') = '' then
    delete from app_rota.manut_prio where placa = p_placa and defeito = p_defeito;
    return json_build_object('ok', true);
  end if;
  if p_prio not in ('alta','urgente') then return json_build_object('ok', false, 'erro', 'Prioridade inválida.'); end if;
  select nome into quem from app_rota.equipe where id = eid;
  insert into app_rota.manut_prio (placa, defeito, prio, atualizado_em, atualizado_por)
  values (left(p_placa,20), left(p_defeito,80), p_prio, now(), quem)
  on conflict (placa, defeito) do update set prio = excluded.prio, atualizado_em = now(), atualizado_por = excluded.atualizado_por;
  return json_build_object('ok', true);
end $f$;

grant execute on function public.eq_manut_prio(text) to anon, authenticated;
grant execute on function public.eq_manut_prio_salvar(text, text, text, text) to anon, authenticated;
