# Plano de aplicação em produção: máquina "Ativos sem passagem" e registro do primeiro contato (migrations `20261214000025_evo_ativos_sem_passagem.sql` e `20261214000026_primeiro_contato.sql`)

Fatia 3 do conector EVO (`docs/DESENHO_CONECTOR_EVO.md`, decisões H5 e H6, aprovadas em 27/10/2026) e o registro do primeiro contato pedido pelo dono em 28/10/2026. Nada disto foi aplicado: tudo aqui precisa da autorização do dono.

**A migration 25 depende da `20261214000021`** (máquina "Cobrança recusada (EVO)"), já **aplicada** em produção (28/10/2026); a 25 se recusa a rodar sem ela (confere a coluna `evo_connectors.charge_since`). A **26 é independente** (só mexe em `contacts` e `messages`) e pode ir antes. Ordem sugerida: 25 e 26 (a 26 pode ir a qualquer momento antes do PR).

## 1. O que muda
**Primeiro contato (migration 26):**
- `contacts.first_contact_at` e `contacts.first_contact_channel`: a Naya registra, **uma vez**, quando o contato escreveu pela primeira vez (data e canal). Quem grava é um gatilho em `messages` (vale para todo caminho de entrada), só com mensagem do contato (`direction = 'in'`, `author = 'contato'`) e só quando o campo está vazio. Nunca pede de novo.
- Retroativo: contatos que já escreveram ganham a data da primeira mensagem que já está no histórico.
- A ficha do contato mostra "Primeiro contato: <data>, quando escreveu pelo <canal>" ou "ainda não escreveu".
- O registro vale como a permissão para a Naya falar por conta própria com o contato; quem pedir para sair continua saindo.

**Máquina "Ativos sem passagem" (migration 25):**
- Tipo novo `ativos_sem_passagem`, de sistema, "Ativos sem passagem (EVO)". Um passo: `steps = [{"text": "...", "days": 14}]` (texto de 1 a 1000 caracteres; de 3 a 90 dias). Sem pesquisa, "parar quando" nem intervalo.
- Um gatilho cria a máquina, **desligada**, quando um conector EVO é criado (empresas que já têm conector também ganham a sua; hoje são 0). Texto padrão: "Oi, {primeiro_nome}! Sentimos sua falta por aqui: já faz {dias} dias que você não passa na academia. Está tudo bem? Se precisar de ajuda para voltar à rotina, é só responder esta mensagem." Padrão de 14 dias.
- `evo_connectors.absence_since`: o dia (no fuso da empresa) em que a máquina foi ligada pela última vez. Só um gatilho a grava.

**Código:**
- **Conector (leitura diária do EVO):** com a máquina ligada, cria uma execução (`automation_runs`) por aluno que ficou ausente: aluno **ativo** no EVO, **que já fez o primeiro contato** (escreveu uma vez para a academia) e com a última passagem na catraca há N dias ou mais. A chave da execução é `ausencia:<data da última passagem>`: **uma mensagem por ausência**; só volta a valer quando o aluno passar de novo. Quem já estava ausente antes de a máquina ser ligada não entra. Só vale espelho atualizado nos últimos 7 dias. No máximo 400 por rodada. Os ausentes que **nunca escreveram** ficam de fora e são só contados (Integrações mostra "N ausente(s) nunca escreveram para a academia e ficaram de fora").
- **Intervalo:** execuções escalonadas, 20 a 40 segundos entre uma e outra.
- **Motor das máquinas** (`processAusencia`), reconferindo tudo na hora de enviar: máquina ainda ligada; aluno ainda ativo e sem passagem depois da data da ausência; **primeiro contato registrado**; não pediu para sair; horário de funcionamento e silêncio (senão **adia**, nunca pula); **teto de 100 mensagens por dia** da máquina (senão adia para o dia seguinte); mensagem sem informação faltando. Modo teste, janela do canal e novas tentativas valem como nas outras máquinas.
- **Conversa:** a máquina usa **só a conversa de WhatsApp (oficial ou por QR) que o aluno já tem**. A Naya **não abre conversa nova**, não cria identidade nem escolhe canal. Sem conversa de WhatsApp (por exemplo, só Instagram), a execução fica "pulada" com o motivo.
- **Telas:** cartão em Máquinas (Relacionamento, só em empresa com conector); página da máquina com os dias (3 a 90) e o editor do texto (nome, nome completo, empresa, dias); contagens em Integrações.

## 2. Estado de produção (leitura de 28/10/2026, somente leitura)
Conferir na pré-validação: 0 conectores EVO; `automations_kind_check` com 12 tipos (depois da 21, já aplicada); 0 máquinas `ativos_sem_passagem`; sem a coluna `absence_since`; `contacts` sem `first_contact_at`; quantos contatos já escreveram (para comparar com o retroativo); contagens de migrations, policies e tabelas.

## 3. Ordem
1. Conferir que a 21 está aplicada (está).
2. Aplicar a 25 e a 26, cada uma com a pré e a pós-validação abaixo.
3. Mesclar o PR **depois** das duas migrations: o código novo lê `evo_connectors.absence_since` e `contacts.first_contact_at`; sem as colunas, a leitura dos conectores e a ficha do contato falham (a ficha é uma tela de uso diário: por isso a 26 vai antes do PR, sem exceção).

## 4. Antes de aplicar (somente leitura)
Repetir a seção 2. Para a 25: a coluna `charge_since` existe (efeito da 21), `absence_since` não existe e não há máquina do tipo novo. Para a 26: `first_contact_at` não existe.

## 5. Depois de aplicar (somente leitura)
**Migration 25:** `automations_kind_check` com 13 tipos; `automations_ativos_sem_passagem_check` existe; `evo_connectors.absence_since` existe; os gatilhos `evo_connectors_ausencia_machine` e `automations_ativos_sem_passagem_on` existem e suas funções não são executáveis por `anon` nem por `authenticated`; 0 máquinas do tipo novo (ou uma por empresa com conector, desligada, com `days = 14`). Simulação em transação com rollback: a máquina nasce desligada; ligar marca `absence_since` com o dia de hoje; `steps` com 2 dias, 91 dias ou sem texto é recusado; a mesma ausência não entra duas vezes.

**Migration 26:** as duas colunas existem em `contacts`; o gatilho `messages_first_contact` existe e a função não é executável por `anon` nem por `authenticated`; o retroativo: a quantidade de contatos com `first_contact_at` é igual à de contatos com alguma mensagem do contato no histórico (conferir os dois números); simulação em transação com rollback: uma mensagem do contato grava a data e o canal, a segunda não muda, e uma mensagem da equipe ou da Naya (saída) não grava nada.

Em ambas: 206 policies e 103 tabelas (nenhuma policy nem tabela nova); migrations 124 (122 hoje + 25 e 26).

- **Resposta a mensagem nossa (decisão de 28/10/2026):** se a conversa começou com mensagem de saída, **ou** a última mensagem enviada foi de máquina ou da equipe (não a resposta da Naya a uma pergunta), a Naya **não pede nome, telefone nem e-mail**; o que o contato disser por conta própria continua sendo guardado. **Telefone** só é pedido fora do WhatsApp (Instagram segue como antes até o dono definir a regra do Instagram).
- **Origem da mensagem:** toda mensagem de máquina grava `payload.origem` (tipo da máquina; `radar` para a fila do Radar; `equipe` quando é da equipe). Quando o contato responde, a IA recebe uma nota dizendo a que ele está respondendo (aniversário, ausência, etc.), com ordem de responder curto e caloroso, sem vender e sem pedir dados.

## 6. Quando a academia piloto for configurada
1. Ligar o conector (plano da E-b). A máquina aparece desligada em Máquinas › Relacionamento.
2. Conferir em Integrações que o espelho anda e que os alunos viram contatos (H3). **Os alunos importados começam sem primeiro contato**: só entram na máquina os que escreverem para o WhatsApp da academia (quem escreve passa a ter o registro).
3. Ajustar os dias e o texto. **Ligar só quando o dono quiser** e, na primeira vez, com o modo teste (o envio vai para o destino de teste, nunca para o aluno).
4. No dia seguinte à primeira leitura, conferir em Máquinas os números (enviadas, puladas e o motivo) e em Integrações quantos ausentes ficaram de fora por nunca terem escrito.

## 7. Rollback
- **Primeiro**, reverter o código (reverter o PR).
- **26:** `supabase/rollbacks/20261214000026_primeiro_contato.down.sql` remove o gatilho e as duas colunas (perde-se só o registro, que o retroativo recria ao subir de novo).
- **25:** `supabase/rollbacks/20261214000025_evo_ativos_sem_passagem.down.sql` remove os gatilhos, as máquinas (e as execuções delas, por cascata), a coluna e volta a lista de tipos à da 21. As mensagens que a máquina já tenha enviado ficam como histórico das conversas.
- Ordem entre as descidas: a 25 e a 26 não dependem uma da outra; as duas vêm **antes** da descida da 21.

## 8. Riscos e limites
- **A Naya só fala com quem escreveu primeiro.** É a escolha do dono (28/10/2026) no lugar de abrir conversa nova pelo QR: some o maior risco de banimento do número e a dúvida de consentimento (o primeiro contato é o aluno procurando a academia). O custo é alcance: alunos que nunca escreveram não recebem; o dono vê quantos são em Integrações. Se quiser alcançá-los depois, é uma decisão nova (WhatsApp oficial com modelo aprovado, por exemplo).
- **Onde o primeiro contato é registrado:** em toda mensagem de entrada, pelo gatilho. Contatos antigos são cobertos pelo retroativo. **Contatos mesclados:** o registro do contato que sobra é o que ele já tinha; se só o contato absorvido tinha escrito, o que sobra fica sem registro até escrever de novo (a mesclagem não foi alterada nesta fatia).
- **Teto e intervalo** (100 por dia e 20 a 40 s entre mensagens, os valores da C8 da cobrança): mantidos. Com a regra de só falar com quem já escreveu, o risco cai; o dono decide se quer baixar ou colocar rampa.
- **Espelho desatualizado:** o espelho do EVO é renovado em voltas de 500 alunos por dia; só vale espelho dos últimos 7 dias, mas alguém que passou ontem ainda pode receber a mensagem. Medir no piloto.
- **Aluno com mais de um registro no EVO** (duas filiais): vale a passagem mais recente das linhas ativas.
- **Janela do WhatsApp oficial:** se o aluno só tem conversa no oficial e a janela de 24 h está fechada, a execução fica "fora da janela".
- **Gatilho em `messages`:** acrescenta um `update` por mensagem de entrada, só quando o contato ainda não tem o registro (depois da primeira, não faz nada).
- Telas não conferidas no navegador (não há conector em produção).

## 9. O que precisa da sua autorização
1. Aplicar a migration 25 e a 26 em produção, com a pré e a pós-validação.
2. Mesclar o PR.
3. Confirmar o ponto do teto da seção 8 (manter 100 por dia e 20 a 40 s, ou mudar).
