# Central de Operações no Portal Logística (Worker `minharota-central`)

Fase 1 da migração do Minha Rota: a **Central de Operações** abre dentro do Portal Logística
(`logistica.solarcuidados.log.br/central`, menu **Equipe**), com o login do portal.
Os dados **continuam no Supabase** (produção). O endereço antigo `minharota.solarcuidados.log.br/central`
continua funcionando com celular + PIN durante a transição.

## Como funciona

```
Navegador ──> Portal Logística (login + 2º fator + permissão "Central de Operações" no perfil)
                 │  Service Binding "CENTRAL", identidade assinada (x-portal-identidade, 60 s)
                 ▼
          Worker minharota-central ──> Supabase (funções eq_* e Edge Functions da Central)
          (token da equipe guardado só aqui, KV SESSOES)
```

* O navegador **não** recebe token nem chave do Supabase; no modo portal o `central.html` chama `/central/sb/...`
  e o Worker troca o token pelo da pessoa.
* Só passam as funções da lista `RPC_OK` / `FN_OK` em `src/worker.js`. `eq_login`, `eq_trocar_pin`, `srv_*` e
  `eq_push_*` são recusadas.
* A sessão da equipe é criada por `srv_sessao_portal(p_email)` (SQL em `supabase/sql/portal-sessao-2026-12-24.sql`),
  que só a chave de serviço executa. A pessoa precisa ter o **mesmo e-mail** cadastrado em `app_rota.equipe.email`.
* Fora do portal (Pages `minharota`) o `central.html` funciona como antes: `window.MR_PORTAL` só é ligado por este Worker.

## Arquivos

| Arquivo | Para quê |
| --- | --- |
| `src/worker.js` | Servidor: identidade do portal, sessão, lista de funções permitidas, página no modo portal |
| `build.mjs` | Copia para `dist/` só os arquivos da Central (roda sozinho antes de publicar) |
| `wrangler.jsonc` | Configuração (KV, variáveis). Segredos ficam só no Cloudflare |

## Configuração no Cloudflare (uma vez)

1. **KV:** Armazenamento e bancos de dados › KV › Criar namespace `minharota-central-sessoes`; colar o ID em `wrangler.jsonc`.
2. **Worker:** Workers e Pages › Criar › Importar repositório `rota-profissional`, **Diretório raiz** `portal-central`,
   nome `minharota-central`.
3. **Segredos** (Configurações › Variáveis e segredos, tipo **Segredo**): `PORTAL_ASSINATURA` (o mesmo do portal) e
   `SUPABASE_SERVICO` (chave de serviço do Supabase).
4. Publicar este Worker **antes** do portal (o portal liga nele pelo Service Binding `CENTRAL`).

## Voltar atrás

Desmarcar a página **Central de Operações** nos Perfis do portal. A Central antiga continua em
`minharota.solarcuidados.log.br/central`. Para desligar de vez: tirar a entrada `/central` de `PAINEIS` no portal.

_Publicação: Workers Builds a partir da branch `fase1-central-portal` (Configurações › Build › Controle da ramificação) até a Fase 1 ser incorporada à `main`._
