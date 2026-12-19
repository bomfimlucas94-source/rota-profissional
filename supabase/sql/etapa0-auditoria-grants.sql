-- ============================================================================
-- Etapa 0 de segurança — AUDITORIA de grants/RLS (somente leitura)
-- ----------------------------------------------------------------------------
-- Como usar: rode no SQL Editor do Supabase (ou psql) e leia os resultados.
-- Este arquivo NÃO altera nada: só há SELECTs executáveis. O bloco de
-- revogação no fim está todo COMENTADO e é só um modelo para revisar.
--
-- Contexto: o app chama RPCs (app_*, eq_*, mot_*) com a chave publicável,
-- ou seja, como papel "anon". Funções internas srv_* (se existirem) NÃO
-- deveriam ser executáveis por anon/authenticated — só por service_role
-- (Edge Functions / backend). Esta auditoria mostra quem pode executar o quê.
-- ============================================================================

-- 1) Funções srv_* no schema public: quem pode executar cada uma?
--    Esperado: anon = false, authenticated = false, service_role = true.
--    "public_executa" true significa que QUALQUER papel pode (grant a PUBLIC,
--    que é o padrão do Postgres ao criar função sem REVOKE).
select
  p.proname                                        as funcao,
  pg_get_function_identity_arguments(p.oid)        as argumentos,
  p.prosecdef                                      as security_definer,
  has_function_privilege('anon',          p.oid, 'EXECUTE') as anon_executa,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_executa,
  has_function_privilege('service_role',  p.oid, 'EXECUTE') as service_role_executa,
  exists (
    select 1
    from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where a.grantee = 0 and a.privilege_type = 'EXECUTE'
  )                                                as public_executa,
  p.proacl                                         as acl_bruta
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname like 'srv\_%'
order by p.proname, argumentos;

-- 2) Panorama: TODAS as funções public executáveis por anon.
--    Confira se só aparecem as RPCs do app (app_*, eq_*, mot_*) e nenhuma
--    função interna/administrativa. security_definer = true merece atenção
--    redobrada: roda com os privilégios do dono, ignorando RLS.
select
  p.proname                                        as funcao,
  pg_get_function_identity_arguments(p.oid)        as argumentos,
  p.prosecdef                                      as security_definer,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_executa,
  has_function_privilege('service_role',  p.oid, 'EXECUTE') as service_role_executa
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and has_function_privilege('anon', p.oid, 'EXECUTE')
order by p.proname, argumentos;

-- 3) Tabelas do schema public SEM Row Level Security.
--    Esperado: nenhuma linha (ou só tabelas sabidamente públicas e sem
--    dado sensível). Tabela sem RLS + grant para anon = leitura/escrita
--    direta via PostgREST, por fora das RPCs.
select
  c.relname        as tabela,
  c.relrowsecurity as rls_ligado,
  c.relforcerowsecurity as rls_forcado,
  c.relacl         as acl_bruta
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')          -- tabelas comuns e particionadas
  and not c.relrowsecurity
order by c.relname;

-- 4) Tabelas com RLS ligado mas SEM nenhuma policy.
--    Com RLS e sem policy, anon/authenticated não acessam nada (só
--    service_role e o dono). Pode ser intencional (acesso só via RPC
--    security definer) — esta lista é para confirmar que é intencional.
select
  c.relname as tabela_sem_policy
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and c.relrowsecurity
  and not exists (
    select 1 from pg_policies pol
    where pol.schemaname = 'public' and pol.tablename = c.relname
  )
order by c.relname;

-- 5) Policies existentes: quem (roles), qual comando e quais condições.
--    Procure por roles contendo anon/public com qual = 'true' em tabelas
--    com dado de paciente/equipe — isso libera a tabela inteira.
select
  tablename  as tabela,
  policyname as policy,
  roles,
  cmd        as comando,
  qual       as condicao_using,
  with_check as condicao_with_check
from pg_policies
where schemaname = 'public'
order by tablename, policyname;

-- 6) Grants diretos de tabela para anon/authenticated (fora das policies).
--    Mesmo com RLS, grant amplo (ex.: DELETE para anon) é superfície a mais;
--    sem RLS, é acesso direto. Esperado: o mínimo, ou nada.
select
  table_name    as tabela,
  grantee       as papel,
  privilege_type as privilegio
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated', 'PUBLIC')
order by table_name, grantee, privilege_type;

-- ============================================================================
-- MODELO DE REVOGAÇÃO — NÃO EXECUTAR SEM REVISAR (tudo comentado)
-- ----------------------------------------------------------------------------
-- Só depois de ler os resultados acima e confirmar, função a função, que
-- nenhum fluxo do app chama a srv_* direto do navegador (o app usa a chave
-- publicável = anon; Edge Functions usam service_role e não são afetadas).
-- Revogar de PUBLIC é essencial: sem isso, anon continua executando pelo
-- grant padrão mesmo após revogar de anon.
--
--   begin;
--   revoke execute on function public.srv_exemplo(tipo_do_arg) from public;
--   revoke execute on function public.srv_exemplo(tipo_do_arg) from anon;
--   revoke execute on function public.srv_exemplo(tipo_do_arg) from authenticated;
--   grant  execute on function public.srv_exemplo(tipo_do_arg) to service_role;
--   -- repetir para cada srv_* confirmada na consulta 1, com a assinatura
--   -- exata (nome + tipos dos argumentos) vinda da coluna "argumentos".
--   commit;
--
-- Para tabelas sem RLS encontradas na consulta 3, o modelo (também revisar
-- antes — ligar RLS sem policy bloqueia anon/authenticated na hora):
--
--   begin;
--   alter table public.tabela_exemplo enable row level security;
--   revoke all on table public.tabela_exemplo from anon, authenticated;
--   commit;
--
-- Depois de qualquer revogação: testar login da Central, app do profissional
-- e app do motorista em preview antes de considerar concluído.
-- ============================================================================
