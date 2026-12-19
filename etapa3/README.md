# Etapa 3 — Solicitações unificadas + bate rota em lote

Módulo próprio, feito para entrar depois na Central nova (etapa 2) como
os submenus **Solicitações** e **Bate rota** de cada operação, sem
depender do código da etapa 2. **Nada aqui escreve de verdade no
SimpliRoute** e nada foi publicado: branch + PR rascunho + preview.

## O que tem

| Arquivo | O que é |
|---|---|
| `solicitacoes.html` | Tela do módulo: filas agrupadas por dia → profissional, bate rota em lote, confirmações de visualização. Roda com **dados de teste no aparelho** (banner na tela) enquanto o backend não é ligado. |
| `etapa3/fluxo.js` | Regras puras (máquina de estados das filas e do pacote), usadas pela tela e pelos testes. |
| `etapa3/integracao.js` | **Camada de integração isolada** — único lugar que fala com o SimpliRoute/backend. Hoje é stub documentado que falha com segurança. |
| `etapa3/popup.js` | Popup de aviso nos apps: fila de avisos, "Entendi"/"Ver visita", confirmação com hora real do clique, selo verde, reenvio de confirmações pendentes. |
| `sw.js` (toque mínimo) | Push passa a carregar o aviso (`aviso_id`, tipo, paciente, texto); ao tocar na notificação, o aviso vai para a página e o popup abre. Comportamento antigo de rota preservado. |
| `index.html`, `motorista.html` (1 linha cada) | Carregam `etapa3/integracao.js` + `etapa3/popup.js`. Sem aviso novo, nada muda na tela. |
| `supabase/sql/etapa3-solicitacoes-bate-rota.sql` | Proposta de banco **não executada**: colunas de fila em `app_rota.solicitacoes`, tabelas do bate rota e das confirmações, RPCs no padrão `eq_*` do repo. |

## Regras que o módulo garante

- **Aprovação ≠ envio.** Profissional pede no app → administrativo da
  equipe pré-aprova (só enxerga a própria equipe) → só o executável
  chega à Logística → Logística aprova para **Aprovadas aguardando
  envio** → só o botão **Enviar para o SimpliRoute**, nos itens
  selecionados, tenta aplicar. Erro mantém o item na fila, com o erro
  visível e a tentativa contada. Sucesso só com resposta real, item a
  item — nunca fingido.
- **Recusa sempre com motivo**, em qualquer fila; o motivo volta no app
  do profissional.
- **Bate rota em lote:** pacote do dia de uma vez → conferência rota a
  rota contra o IW (OK ou divergência apontada, sem corrigir ali) →
  **Devolver conferência completa** só libera com tudo conferido →
  rota com OK pode ir ao app; divergência fica bloqueada e volta em
  **pacote de reconferência**.
- **Popup + "entendi":** aviso em fila, um de cada vez, só sai pelo
  Entendi/Ver visita; clique registra a hora real; Central vê
  confirmado × aguardando em **Confirmações de visualização**.
- Item crítico nunca bloqueia nada aqui; sem balanceamento (nenhuma
  visita muda de profissional); enfermeiro de rota sem check-in;
  permissões só em Cadastros (etapa 2) — o seletor "Ver como" da tela é
  só para conferir o fluxo no preview. O texto do popup não menciona o
  sistema de bastidor (avaliador não vê).

## O que é stub / depende de backend

1. **Envio ao SimpliRoute** (`etapa3/integracao.js`): sem
   `window.ETAPA3_EDGE_URL` configurado, falha com segurança e mantém a
   fila. Para ligar: criar a edge function no padrão do repo
   (`supabase/functions/<nome>`, sessão validada no servidor, token só
   no cofre), **depois do teste prático da API** (excluir visita,
   reenviar rota, erro tratado), respondendo sucesso/erro **por item** e
   gravando via `eq_etapa3_envio_resultado` (só `service_role`).
2. **Filas reais**: rodar o SQL da etapa 3 (revisado, com backfill dos
   pedidos antigos e junto da etapa 0) e trocar os dados de teste da
   tela pelas RPCs `eq_etapa3_filas` / `eq_etapa3_decidir`. Faltam ainda
   as RPCs de montar/marcar o pacote do bate rota e de listar
   confirmações (desenho no SQL; a devolução já está lá).
3. **Push com app fechado**: assinatura e recebimento já existem hoje
   (`eq_push_inscrever`/`app_push_salvar`/`mot_push_salvar` + `sw.js`).
   Falta o backend enviar o payload com `aviso_id`/`tipo`/`paciente`/
   `texto`/`url` ao criar o aviso em `avisos_visualizacao`, e a RPC de
   confirmação do motorista/terceirizado (a do profissional está no
   SQL como `app_etapa3_confirmar`). Sem backend, a confirmação do
   "entendi" fica em fila local no aparelho e é reenviada ao abrir o
   app — não é dada como registrada.
4. **Integração na Central nova** (etapa 2): embutir `solicitacoes.html`
   / seus submenus em Visita Médica e Enfermagem Visitadora, passando
   sessão e permissões de Cadastros. Implantação entra na etapa 4
   (inclusive "Remarcadas para amanhã", que é só dela).

## Como testar no preview

Abrir `solicitacoes.html` no preview: trocar o papel em "Ver como",
pré-aprovar como administrativo, aprovar como Logística, selecionar em
**Aprovadas aguardando envio** e apertar **Enviar para o SimpliRoute**
→ erro visível e item continua na fila (é o comportamento certo
enquanto a integração não está ligada). No **Bate rota**: enviar o
pacote (Logística), conferir as rotas (administrativo) e ver a
devolução só liberar com tudo conferido. Em **Confirmações**:
"Simular popup", tocar em **Entendi** e ver a confirmação registrada
com a hora.
