-- Minha Rota · Fase 2 (30/12/2026): lista de ligações portal ↔ Minha Rota para o Administrador do portal.
-- Só leitura. Só o Worker "minharota-app" (chave secreta = service_role) chama.
-- Pré-requisito: portal-apps-2026-12-29.sql. Desfazer: drop function public.srv_app_vinculos();

do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'app_rota' and table_name = 'mot_app' and column_name = 'portal_id') then
    raise exception 'Rode antes portal-apps-2026-12-29.sql.';
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.srv_app_vinculos()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'app_rota', 'public'
AS $function$
  select json_build_object(
    'ativos', json_build_object(
      'profissional', (select count(*) from app_rota.profissionais where ativo),
      'motorista',    (select count(*) from app_rota.mot_app where ativo)),
    'vinculos', coalesce((select json_agg(x order by x.nome) from (
      select 'profissional' as tipo, p.nome, coalesce(p.especialidade, '') as detalhe, p.portal_id, p.ativo,
             right(p.celular, 4) as cel4,
             (select max(s.criado_em) from app_rota.sessoes s where s.profissional_id = p.id and s.origem = 'portal') as sessao_em
        from app_rota.profissionais p where p.portal_id is not null
      union all
      select 'motorista', m.nome, m.tipo, m.portal_id, m.ativo,
             right(coalesce(m.celular, ''), 4),
             (select max(s.criado_em) from app_rota.mot_sessoes s where s.motorista_id = m.id and s.origem = 'portal')
        from app_rota.mot_app m where m.portal_id is not null
    ) x), '[]'::json))
$function$;

revoke all on function public.srv_app_vinculos() from public, anon, authenticated;
grant execute on function public.srv_app_vinculos() to service_role;
