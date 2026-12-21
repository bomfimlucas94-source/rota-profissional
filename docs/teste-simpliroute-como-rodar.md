# Teste prático da API do SimpliRoute — como publicar e disparar

Função temporária `teste-simpliroute` + página `teste-simpliroute.html`.
Responde à pergunta da Implantação: criar visita fora do SimpliRoute e encaixar
dentro de uma rota existente, na posição escolhida. Só dados fictícios
“TESTE — APAGAR”, dia futuro vazio, motorista Dirceu, skill do Dr. Leonardo Vasques.
O token do SimpliRoute nunca sai do cofre do banco.

## 1. Publicar a função no Supabase (Lucas)

Opção A — pelo painel (sem instalar nada):
1. Abra o Supabase do projeto → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Nome da função: `teste-simpliroute`.
3. Apague o código de exemplo, cole todo o conteúdo de
   `supabase/functions/teste-simpliroute/index.ts` deste PR e clique em **Deploy**.
   Antes do Deploy, confira no topo do código colado a linha
   `VERSÃO DO CÓDIGO: teste-simpliroute-v4-2026-12-20`. Depois, a resposta do
   passo 0 precisa trazer `"versao_funcao": "teste-simpliroute-v4-2026-12-20"`,
   `"passo": 0` e `"dia_de_teste"` — sem esse marcador (ou com campos como
   `dia_teste`/`usuarios_status`), o código deployado **não** é o deste PR:
   pare, não crie nada e cole o arquivo de novo.
4. Em **Edge Functions → Secrets** (ou Project Settings → Edge Functions),
   adicione o secret `TESTE_SIMPLIROUTE_ATIVO` com valor `1`.
   Sem esse secret a função responde “desligada” — é a trava de segurança.
5. Se o painel perguntar sobre **Verify JWT**: deixe como nas outras funções da
   Central (a sessão é validada dentro da função, via `eq_check`, perfil Logística).

Opção B — pela CLI, na pasta do repositório:
```sh
supabase functions deploy teste-simpliroute
supabase secrets set TESTE_SIMPLIROUTE_ATIVO=1
```

## 2. Disparar o teste (logado na Central)

1. Abra o preview deste PR, entre na Central (`central.html`) com seu login
   de Logística **neste mesmo endereço** e, na mesma aba, troque o final do
   endereço para `teste-simpliroute.html`.
2. Toque **0 · Leituras**. Confira: dia de teste vazio, ID do Dirceu,
   skill do Dr. Leonardo Vasques e a lista de veículos. Escolha um veículo e
   preencha o ID dele. Se Dirceu ou a skill não aparecerem, pare e mande a
   resposta para o Muse — não crie nada.
3. **1 · Criar rota de teste** (digite a confirmação pedida). Anote `rota_id`
   e os IDs das 3 visitas fictícias (a página já preenche os campos).
4. **2 · Criar visita avulsa de teste.** Anote o `visita_id`.
5. **3 · Conferir o que gravou.** Veja campo a campo: janela, duração,
   referência IW, skill, tipo, prioridade.
6. **4 · Encaixar na rota.** É a hipótese principal: a visita entra na rota
   existente, na posição 2, com horário estimado.
7. **5 · Conferir a rota.** Ordem e horários das 4 visitas.
8. **6 · Limpar.** Apaga as visitas de teste (só apaga título “TESTE — APAGAR”)
   e tenta apagar a rota; se a rota sobrar, apague na tela do SimpliRoute.

A cada passo, copie a resposta da caixa preta e mande para o Muse.
Não tem token nessas respostas.

## 3. O que cada resultado significa

- **Passos 0–3 OK:** dá para criar visita avulsa real pela API, com os campos
  que voltaram gravados. A etapa 4 (Implantação) pode trocar o stub por
  criação de verdade, ainda sem encaixe.
- **Passo 4 OK (`rota_depois` = rota de teste, ordem 2):** desenho completo
  liberado — aprovar ≠ criar; o botão cria dentro da rota escolhida.
  A etapa 3 ganha o caminho de envio real das mudanças aprovadas.
- **Passo 4 recusado nas duas tentativas:** esse caminho não encaixa.
  Alternativas: criar rota nova no plano com a visita, ou recriar rota/plano
  com a visita dentro — decisão do Lucas com o custo de cada uma.
- **Erro de sessão/perfil:** entre na Central do preview com perfil Logística.
- **“Função desligada”:** falta o secret `TESTE_SIMPLIROUTE_ATIVO=1`.

## 4. Depois do teste (obrigatório)

1. Apague o secret `TESTE_SIMPLIROUTE_ATIVO` no Supabase.
2. Remova a função `teste-simpliroute` (painel → Edge Functions → … → Delete,
   ou `supabase functions delete teste-simpliroute`).
3. Não faça merge deste PR: ele é só o veículo do teste. Feche o PR e apague
   a branch depois que as evidências forem registradas.
