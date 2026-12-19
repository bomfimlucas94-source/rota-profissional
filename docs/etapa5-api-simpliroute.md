# Etapa 5 — o que a API do SimpliRoute faz de fato (preparação, 19/12/2026)

Levantamento **sem nenhuma chamada autenticada nova e sem escrita em produção**:
código deste repositório + documentação oficial pública
(https://documentation.simpliroute.com/). Token nunca aparece aqui: ele vive
no cofre do banco e só é lido dentro das edge functions no servidor.

## Resposta direta: criar visita fora do SimpliRoute e enviar para lá

**Sim, dá — por três caminhos documentados, um deles já exercitado neste
repositório:**

1. **Plano novo com rotas e visitas dentro** — `POST /v1/plans/create-plan/`
   (documentação oficial, seção "Create Plan"). É o caminho do script
   `scripts/criar-visita-teste.ps1` (linhas 94–135): monta plano → rota
   (motorista + veículo) → visitas com título, endereço, latitude/longitude,
   ordem, janela (`window_start`/`window_end`), duração, contato, referência,
   notas, data e horários estimados. O script foi feito para testar foto no
   app, com simulação por padrão e confirmação digitada para executar — ou
   seja, o formato já foi montado contra a conta real; **nesta preparação ele
   não foi executado de novo**.
2. **Visita avulsa (fora de rota)** — `POST /v1/routes/visits/` com array de
   visitas (doc oficial, "Create a visit with items"). Obrigatórios só
   título, endereço e `planned_date`; aceita coordenadas, as duas janelas,
   duração, contato (nome/telefone/e-mail), referência, notas,
   `skills_required`/`skills_optional` (IDs de skill — o profissional),
   tags, `visit_type`, prioridade e itens. A visita nasce sem rota
   (`route: null` no exemplo oficial) e entra depois no planejamento.
3. **Rota nova em plano existente** — `POST /v1/routes/routes/` com veículo,
   motorista, data, partida/chegada e `plan` (doc oficial, "Create routes").

**O ponto que ainda NÃO está provado** é exatamente o desenho da Implantação:
inserir uma visita nova **dentro de uma rota que já existe e já está rodando**,
na posição escolhida. A documentação não traz um endpoint "adicionar visita à
rota"; o objeto visita tem os campos `route` e `order`, e existe
`PATCH /v1/routes/visits/{id}/`, então a hipótese de trabalho é: criar a visita
avulsa e depois `PATCH {route, order, estimated_time_arrival, ...}` — ou criar
já com `route`/`order` no corpo. **Isso precisa do teste prático mínimo abaixo
antes de prometer o botão "Criar visita no SimpliRoute" dentro da rota.**
Avisos da própria documentação que afetam o desenho:

- Excluir visita de rota montada **não recalcula** os horários seguintes
  (doc, "Delete a visit") — quem recalcula é a nossa Central (modo sombra) e
  grava os novos horários estimados, ou a tela do SimpliRoute.
- `visit_type` na criação: o script local registra que **não é gravável na
  criação** (ajustar na tela); a ajuda oficial diz para incluir `visit_type`
  com a chave do tipo ao criar via API. Contradição a resolver no teste.
- Anexos: foto na visita existe e já é usada em produção pelo app do
  motorista — `POST /v1/routes/visits/multiple/pictures/` (multipart), em
  `supabase/functions/motorista/index.ts` (`enviaFotoSR`). Comprovante de
  pedágio/estacionamento do avaliador segue esse mesmo caminho, direto na
  visita, nunca guardado na Central.

## Mapa de capacidades (evidência)

| Capacidade | Situação | Evidência |
|---|---|---|
| Listar rotas do dia | **Funciona hoje** | `GET /v1/routes/routes/?planned_date=` em `frota-ao-vivo/index.ts:130`, `motorista/index.ts:162`, `visita-endereco/index.ts:121` |
| Listar visitas do dia (paginado) | **Funciona hoje** | `GET /v1/routes/visits/paginated/?planned_date=&page_size=500` nos três arquivos acima |
| Detalhe de uma visita | **Funciona hoje** (endereço/coords/título) | `GET /v1/routes/visits/{id}/` em `visita-endereco/index.ts:134`; detalhe completo `GET /v1/plans/visits/{id}/detail/` só documentado |
| Veículos do plano / skills / motoristas / depots | **Funciona hoje** (leitura) | `/v1/plans/{dia}/vehicles/`, `/v1/routes/skills/`, `/v1/accounts/drivers/`, `/v1/routes/vehicles|depots|warehouses/` em `frota-ao-vivo` e `visita-endereco` (ação `origens`) |
| Editar endereço/pin da visita | **Funciona hoje** | `PATCH /v1/routes/visits/{id}/` {latitude, longitude, address} em `visita-endereco/index.ts:145` (coordenadas com 6 casas) |
| Reordenar / janela / duração de rota existente | **Funciona hoje via servidor fora do repo** | Central chama a edge function `rota-editar` (ações carregar/simular/otimizar/aplicar, `central.html:850-954`); o código dela **não está neste repositório** — não auditável aqui |
| Criar plano com rotas+visitas | **Funciona hoje via servidor fora do repo + script local** | Central chama `planejar` ação `criar` (`central.html:962-1038`, "Criar plano no SimpliRoute"); formato conferido em `scripts/criar-visita-teste.ps1` e na doc oficial |
| Ler rotas médicas p/ Envio de rotas | **Funciona hoje via servidor fora do repo** | Edge function `simpliroute` chamada em `central.html:433`; código fora do repo |
| Check-in / checkout / iniciar / finalizar rota | **Funciona hoje** | `POST /v1/mobile/visit/{id}/checkin|checkout/` e `POST /v1/events/register/` em `motorista/index.ts:556-598` (token de integração como co-motorista) |
| Foto/anexo na visita | **Funciona hoje** | `POST /v1/routes/visits/multiple/pictures/` em `motorista/index.ts:208`, com tentativas conta/integração e log |
| Co-motorista na rota | **Funciona hoje** | `PATCH /v1/routes/routes/{id}/` {codrivers} em `motorista/index.ts:173` |
| Criar visita avulsa | **Documentado, não usado no sistema** | `POST /v1/routes/visits/` (doc oficial); nenhum uso neste repo |
| Inserir visita em rota existente (posição) | **Não testado — é o teste que falta** | Sem endpoint documentado; hipótese PATCH {route, order} |
| Excluir visita | **Documentado + script local** | `DELETE /v1/routes/visits/{id}/` em `criar-visita-teste.ps1:87` (limpeza de teste); não usado pela Central; não recalcula horários (doc) |
| Webhooks (plano/rota criada/editada/iniciada/finalizada, checkout, on-its-way) | **Documentado, não usado** | `POST/GET/PUT/DELETE /v1/addons/webhooks/` (doc oficial); hoje o sistema consulta (polling), não recebe webhook |
| Status da rota/visita | **Funciona hoje** (leitura) | `status` pending/started/finished e pending/completed/failed lidos em `frota-ao-vivo` e `motorista` |

Onde o token vive: cofre do banco, lido só no servidor — RPC
`sr_token_servico` (Central: `frota-ao-vivo`, `visita-endereco`) e
`srv_sr_tokens` (motorista: token da conta + token de integração). Nenhum
token no front; o script de teste pede o token na hora, sem gravar.

Edge functions que a Central chama mas **não estão neste repositório**
(confirmado em 14/12 e ainda verdade): `simpliroute`, `rota-editar`,
`planejar`, `localizacoes`, `push-rota`, `push-chat`, `gps-qr`. Sem o código
delas, "funciona hoje" acima é pelo comportamento da tela, não auditoria.

## Teste prático mínimo e seguro (o que falta, na ordem)

Nada disso foi executado nesta preparação. Cada passo é reversível e usa
visita de teste claramente marcada, fora de paciente real:

1. **Só leitura** (edge function nova em preview ou script local do Lucas):
   `GET /v1/accounts/me/`, listar rotas/visitas de um dia futuro vazio e
   skills — confirma token, IDs de skill do profissional e formato real.
2. **Criar visita avulsa de teste** num dia futuro: `POST /v1/routes/visits/`
   com título "TESTE IMPLANTACAO - NAO ATENDER", endereço da base, janela,
   `skills_required` do avaliador de teste e `visit_type` — conferir o que
   voltou gravado (resolve a contradição do `visit_type`) e **excluir em
   seguida** com `DELETE`.
3. **Inserir em rota existente de teste**: criar plano/rota de teste pelo
   caminho já conhecido (`create-plan`, como o script faz), criar a visita
   avulsa e tentar `PATCH {route, order, estimated_time_arrival}`; conferir
   na tela e pela leitura se ela entrou na posição, se o app do motorista a
   mostra e o que acontece com os horários das seguintes. Limpar tudo.
4. **Anexo**: foto de teste na visita de teste pelo endpoint já usado em
   produção e conferir onde ela aparece.

O que Lucas precisa autorizar/fornecer: o "pode testar" para os passos 2–3
(escrita mínima e reversível na conta real, ou uma conta/ambiente de teste se
existir), um motorista/veículo de teste e o dia futuro vazio. O token continua
só no servidor/script local dele — nunca em chat.

## Modo sombra nesta branch

`roteador-sombra.html` + `roteador-sombra-core.js` (fixture fictícia marcada):
otimiza só a ordem dentro do profissional por matriz OSRM (×1,3, como hoje),
janela com motivo e alerta de inviabilidade sem forçar, visita fixada,
remoção com motivo + reotimização, comparativo km/tempo antes×depois, busca
de endereço com desambiguação (sem arrastar pin), alocação de motorista só
como estrutura com bloqueios de folga/conflito, e botão de envio **desligado**
(stub documentado no core). Teste de lógica: `node roteador-sombra.teste.mjs`.
Critério da etapa: sombra comparado a dias reais e aprovado por Lucas antes
de qualquer envio existir.
