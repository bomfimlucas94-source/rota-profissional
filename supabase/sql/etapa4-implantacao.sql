-- minharota · Etapa 4 — Implantação: tabelas propostas.
-- ⚠️ ARQUIVO NÃO EXECUTADO. Nada aqui rodou no servidor.
-- Rodar somente com aprovação de Lucas, junto da etapa 0 (grants/RLS):
-- RLS ligada e NENHUMA policy para anon/authenticated = acesso só via
-- service_role nas funções de servidor (padrão srv_*), nunca direto do front.
--
-- Decisões abertas que este desenho NÃO inventa:
--  - prazo de avaliação em residência: coluna prazo_min fica NULL até
--    Lucas definir o valor (só P0 tem SLA fechado: 240 min);
--  - convênios além de Bradesco/Amil/Casse: texto livre 'Outros (a definir)'
--    até a lista completa ser fechada;
--  - abas Administrativo Implantação / Enfermeiros Avaliadores em
--    Cadastros: proposta aguardando decisão (permissões são etapa 2).
-- Comprovante de pedágio/estacionamento NÃO tem tabela nem storage aqui:
-- vai direto anexado à visita no SimpliRoute, nunca guardado na Central.

create table if not exists public.implantacao_pedidos (
  id            bigint generated always as identity primary key,
  paciente      text not null,
  iw_id         text not null,
  endereco      text not null,
  telefone      text not null,
  medico        text not null,
  tipo          text not null check (tipo in ('Avaliação','Admissão','Avaliação + Admissão')),
  convenio      text not null, -- Bradesco | Amil | Casse | Outros (a definir)
  local         text not null check (local in ('Hospital','Residência')),
  prioridade    smallint not null check (prioridade between 0 and 3), -- calculada na subida do cartão
  prazo_min     integer, -- 240 só para P0; residência = NULL (a definir)
  estado        text not null default 'aguardando'
                check (estado in ('aguardando','aprovado','criado','recusado')),
  rota_sugerida text,
  rota_escolhida text,
  id_visita     text, -- id real no SimpliRoute; só preenchido com resposta da API
  erro_envio    text, -- último erro visível na fila
  motivo_recusa text,
  criado_por    text,
  criado_em     timestamptz not null default now(),
  aprovado_em   timestamptz,
  criado_visita_em timestamptz
);

create table if not exists public.implantacao_solicitacoes (
  id            bigint generated always as identity primary key,
  tipo          text not null check (tipo in ('retirada','remarcacao')),
  avaliador     text not null,
  paciente      text not null,
  iw_id         text,
  id_visita     text,
  motivo        text not null, -- retirada/remarcação sempre com motivo
  justificativa text,
  novo_horario  text,
  outro_dia     boolean not null default false, -- true => fila Remarcadas para amanhã
  estado        text not null default 'aguardando_aprovacao'
                check (estado in ('aguardando_aprovacao','aprovada_aguardando_envio','enviada','recusada')),
  motivo_recusa text, -- volta no aplicativo do avaliador
  erro_envio    text,
  criado_em     timestamptz not null default now(),
  decidido_em   timestamptz,
  enviado_em    timestamptz
);

create table if not exists public.implantacao_confirmacoes (
  id            bigint generated always as identity primary key,
  profissional  text not null,
  aviso         text not null, -- 'Nova visita adicionada' | 'Mudança na sua rota'
  paciente      text not null,
  enviado_em    timestamptz not null default now(),
  confirmado_em timestamptz -- clique no "entendi"; NULL = aguardando
);

alter table public.implantacao_pedidos      enable row level security;
alter table public.implantacao_solicitacoes enable row level security;
alter table public.implantacao_confirmacoes enable row level security;

-- Sem policies: anon/authenticated não leem nem escrevem direto.
-- Acesso somente pelas funções de servidor (service_role), com
-- autorização por perfil/equipe dentro da função (etapa 0).
revoke all on public.implantacao_pedidos      from anon, authenticated;
revoke all on public.implantacao_solicitacoes from anon, authenticated;
revoke all on public.implantacao_confirmacoes from anon, authenticated;
