# Minha Rota · apps pelo Portal Logística (Worker `minharota-app`)

Fase 2 da migração (29/12/2026). Serve o **app do profissional** (`index.html`) e o **app do motorista** (`motorista.html`)
dentro do portal, em **logistica.solarcuidados.log.br/minharota**, em tela cheia, com login do Portal Logística.

- Sem endereço público: só o Worker `portal-logistica` chama este Worker (Service Binding `MINHAROTA`).
- O portal confere sessão, 2º fator e a página **Minha Rota** do perfil; aqui a identidade assinada é conferida de novo.
- 1º acesso: a pessoa confirma uma vez o celular + PIN de hoje (`srv_app_vincular`). Depois, a entrada é só pelo portal.
- A sessão do app é aberta pelo Worker (`srv_app_sessao`, chave secreta) e o token fica só no KV. O navegador não recebe token.
- Sessão: até 14 h e nunca além da sessão do portal. Motorista: termina às 22h e só reabre com novo login no portal.
- Só passam as funções do app da pessoa (lista `PERMITIDAS` em `src/worker.js`).
- SQL no Supabase: `supabase/sql/portal-apps-2026-12-29.sql`.

## Publicação (Cloudflare › Workers e Pages)
1. **Criar › Importar um repositório** › `rota-profissional`, ramo `main`, **Diretório raiz** = `portal-app`.
2. Segredos (tipo **Segredo**): `PORTAL_ASSINATURA` (mesmo valor do portal) e `SUPABASE_SERVICO` (chave secreta "minharota-app" do Supabase).
3. Só depois de este Worker existir, publicar o `portal-logistica` com a ligação `MINHAROTA` (senão a publicação do portal falha).

O endereço antigo (minharota.solarcuidados.log.br, celular + PIN) continua funcionando até o desligamento (7 dias após a liberação geral).
