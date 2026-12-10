-- Minha Rota · duração real das visitas (mediana por paciente, últimos 90 dias) para o Roteador.
-- Rode tudo de uma vez no SQL Editor do Supabase (projeto entregas-programadas). Pode rodar mais de uma vez.
-- Só lê public.visitas_simpliroute; não altera dados. Para desfazer: drop function public.eq_duracoes(text);

create or replace function public.eq_duracoes(p_token text)
 returns json language plpgsql security definer set search_path to 'app_rota','public'
as $f$
declare eid bigint := app_rota._sessao_eq(p_token); am jsonb; it json;
begin
  if eid is null then return json_build_object('ok', false, 'erro', 'sessao'); end if;
  select to_jsonb(v) into am from public.visitas_simpliroute v limit 1;   -- amostra de uma linha, para conferir os nomes das colunas
  begin
    select coalesce(json_agg(x), '[]'::json) into it from (
      select titulo, count(*) as n, round((percentile_cont(0.5) within group (order by mins))::numeric, 1) as med
      from (
        select j->>'titulo' as titulo,
               extract(epoch from (coalesce(j->>'checkout_time', j->>'checkout')::timestamptz - coalesce(j->>'checkin_time', j->>'checkin')::timestamptz)) / 60.0 as mins
        from (select to_jsonb(v) as j from public.visitas_simpliroute v) s
        where (j->>'dia') >= to_char(current_date - 90, 'YYYY-MM-DD')
      ) q
      where mins between 3 and 180 and titulo is not null
      group by titulo having count(*) >= 2
    ) x;
    return json_build_object('ok', true, 'itens', it, 'amostra', am);
  exception when others then
    return json_build_object('ok', true, 'itens', '[]'::json, 'amostra', am, 'erro', sqlerrm);
  end;
end $f$;
grant execute on function public.eq_duracoes(text) to anon, authenticated;
