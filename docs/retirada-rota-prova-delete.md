# Retirada de paciente da rota — roteiro da prova que falta

Preparado em 21/12/2026. **Aguardando autorização explícita de Lucas.**
Nada aqui foi executado: sem escrita real no SimpliRoute, sem deploy,
sem SQL executado.

## O que já está provado e o que falta

Provado em 20/12/2026 pelo caminho seguro (função de teste no
servidor, token só no cofre, login da Central, confirmações digitadas):
criar visita fora do SimpliRoute, encaixar numa rota existente na
posição escolhida e renumerar a rota inteira conferindo de volta.

Falta provar uma peça só: **excluir a visita**
(`DELETE /v1/routes/visits/{id}/`, documentado e já codificado na
função de teste, mas nunca executado contra a API real — o plano de
teste foi apagado na mão).

## Roteiro da prova (depois do "pode testar")

Mesmo caminho seguro do teste de 20/12, na mesma aba do login da
Central, com confirmação digitada antes de cada escrita:

1. **Leituras:** confirmar um dia futuro vazio e anotar rota/visitas
   existentes nesse dia para não tocar em nada fora do teste.
2. **Criar a rota de teste** nesse dia vazio, com 3 visitas fictícias
   `TESTE — APAGAR` em horários espaçados (ex.: 09:00, 11:00, 13:00).
3. **Conferir** a rota de volta: 3 visitas, ordens 1, 2, 3.
4. **Excluir a visita do meio** (`TESTE — APAGAR`, posição 2) pelo
   DELETE, com confirmação digitada. Mostrar o resultado ao Lucas
   antes de qualquer limpeza.
5. **Reler a rota:** a visita excluída sumiu; conferir como ficaram
   ordens e horários das outras duas (a documentação diz que excluir
   não recalcula os seguintes — é isso que a prova confirma).
6. **Renumerar e recalcular** as restantes para 1, 2, reler e
   conferir ordem fechada.
7. **Limpeza:** apagar as visitas de teste restantes e a rota/plano
   de teste; reler o dia e confirmar que voltou ao estado inicial,
   sem tocar em visita que já existia fora do teste.
8. **Fechar o teste:** desligar/remover a função de teste e o secret
   de ativação, como já combinado para o PR #16.

Critério de sucesso: DELETE aceito, visita fora na releitura,
renumeração 1..N conferida e dia limpo no fim. Se o DELETE for
recusado, parar, mostrar a evidência e não tentar variações sem o
Lucas ver.

## Depois da prova, para ligar de verdade

1. Executar `supabase/sql/retirada-rota.sql` (histórico, cópia
   mínima do mesmo dia, avisos; tabelas fechadas, só servidor).
2. Deploy da função `supabase/functions/retirada-rota` **desligada**
   e teste da trava: confirmar na tela que ela responde erro visível
   e nada exclui.
3. Ligar o modal compartilhado (`retirada-rota.js`) no roteirizador
   inteligente da etapa 5, que vai substituir o Roteador atual, e em
   Solicitações ("Enviar exclusão") compartilhando a mesma execução,
   sem duplicar lógica. Não construir no Roteador atual.
4. Só então, com o "pode subir" de Lucas, ativar
   `RETIRADA_ROTA_ATIVA=1` e publicar, com volta garantida
   (desativar o secret desliga a execução na hora).

## Como testar o preview de hoje

Abrir `retirada-rota-preview.html` no endereço de preview da branch:
duas seções (Solicitações e roteirizador inteligente) com
rota fictícia. Simulação ligada mostra sucesso rotulado, renumeração,
histórico e desfazer; cenário de falha parcial mostra a pendência;
simulação desligada mostra a trava com erro visível e nada excluído.
