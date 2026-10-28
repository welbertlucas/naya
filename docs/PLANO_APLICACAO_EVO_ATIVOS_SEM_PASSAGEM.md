# Plano de aplicação em produção: máquina "Ativos sem passagem" (migration `20261214000025_evo_ativos_sem_passagem.sql`)

Fatia 3 do conector EVO (`docs/DESENHO_CONECTOR_EVO.md`, decisões H5 e H6, aprovadas em 27/10/2026). Nada disto foi aplicado: tudo aqui precisa da autorização do dono.

**Depende da migration `20261214000021` (máquina "Cobrança recusada (EVO)")**, que ainda **não** está aplicada em produção. A migration 25 se recusa a rodar sem ela (confere a coluna `evo_connectors.charge_since`). Ordem: aplicar a 21 (com o plano dela) e depois a 25.

## 1. O que muda
**Banco (migration):**
- Tipo novo de máquina, `ativos_sem_passagem`, de sistema, com o nome "Ativos sem passagem (EVO)". Um passo só: `steps = [{"text": "...", "days": 14}]` (texto de 1 a 1000 caracteres; de 3 a 90 dias). Sem pesquisa, "parar quando" nem intervalo.
- Um gatilho cria a máquina, **desligada**, quando um conector EVO é criado (as empresas que já têm conector também ganham a sua; hoje são 0). Texto padrão: "Oi, {primeiro_nome}! Sentimos sua falta por aqui: já faz {dias} dias que você não passa na academia. Está tudo bem? Se precisar de ajuda para voltar à rotina, é só responder esta mensagem." Padrão de 14 dias.
- Coluna nova `evo_connectors.absence_since`: o dia (no fuso da empresa) em que a máquina foi ligada pela última vez. Só um gatilho a grava (quando a máquina passa de desligada para ligada); a sessão não grava, porque `evo_connectors` só aceita escrita do servidor.

**Código:**
- **Conector (leitura diária do EVO):** depois de cada leitura, com a máquina ligada, cria uma execução (`automation_runs`) por aluno ausente: aluno **ativo** no EVO, com a última passagem na catraca há N dias ou mais. A chave da execução é `ausencia:<data da última passagem>`: **uma mensagem por ausência**; só volta a valer quando o aluno passar de novo. Quem já estava ausente antes de a máquina ser ligada não entra (só quem completa os N dias depois do dia em que ela foi ligada). Só vale a passagem de alunos cujo espelho foi atualizado nos últimos 7 dias. No máximo 400 por rodada.
- **Intervalo:** as execuções saem escalonadas, 20 a 40 segundos entre uma e outra (as novas começam depois das que já estão na fila).
- **Motor das máquinas** (`processAusencia`), reconferindo tudo na hora de enviar: máquina ainda ligada; aluno ainda ativo e sem passagem depois da data da ausência; não pediu para sair; dentro do horário de funcionamento e fora do silêncio (senão **adia**, nunca pula); **teto de 100 mensagens por dia** da máquina (senão adia para o dia seguinte); mensagem sem informação faltando. Modo teste, janela do canal e novas tentativas valem como nas outras máquinas.
- **Primeiro contato (o ponto novo):** os alunos viram contatos (H3) mas nunca escreveram, então não têm conversa. A máquina usa a conversa de WhatsApp que o aluno já tenha (oficial ou por QR). Se não houver, **abre uma conversa no WhatsApp por QR conectado da empresa**, registrando o celular dele como identidade no canal (se o número já pertencer a outro contato, não abre), deixando a conversa com a IA (se ele responder, a Naya segue). Sem WhatsApp por QR conectado ou sem celular válido, a execução fica "pulada" com o motivo.
- **Telas:** cartão no quadro de Máquinas (Relacionamento, só em empresa com conector); página da máquina com os dias (3 a 90) e o editor do texto (botões: nome, nome completo, empresa, dias); Configurações › Integrações mostra quantos alunos entraram na fila na última leitura.

## 2. Estado de produção (leitura de 28/10/2026, somente leitura)
Conferir na pré-validação (depois de aplicar a 21): 0 conectores EVO, `automations_kind_check` com 12 tipos, 0 máquinas `ativos_sem_passagem`, sem a coluna `absence_since`; contagens de migrations, policies e tabelas.

## 3. Ordem
1. Aplicar a 21 (plano `PLANO_APLICACAO_EVO_MAQUINA_COBRANCA.md`) e conferir.
2. Aplicar a 25 com a pré e a pós-validação abaixo.
3. Mesclar o PR **depois** da migration: o código novo lê `evo_connectors.absence_since`; sem a coluna, a leitura dos conectores falha e o worker não roda nenhum conector (hoje não há conector, então seria inofensivo, mas a ordem acima é a segura).

## 4. Antes de aplicar (somente leitura)
Repetir a seção 2 e conferir que a coluna `charge_since` existe (efeito da 21), `absence_since` não existe e não há máquina do tipo novo.

## 5. Depois de aplicar (somente leitura)
- `automations_kind_check` com 13 tipos; `automations_ativos_sem_passagem_check` existe; `evo_connectors.absence_since` existe.
- Os gatilhos `evo_connectors_ausencia_machine` e `automations_ativos_sem_passagem_on` existem; as funções não são executáveis por `anon` nem por `authenticated`.
- 0 máquinas `ativos_sem_passagem` (ou uma por empresa com conector, desligada, com `days = 14`).
- **Simulação em transação com rollback:** com um conector, conferir que a máquina nasce desligada; ligar marca `absence_since` com o dia de hoje; um `steps` com 2 dias, 91 dias ou sem texto é recusado; a mesma ausência não entra duas vezes (chave única).

## 6. Quando a academia piloto for configurada
1. Ligar o conector (plano da E-b). A máquina aparece desligada em Máquinas › Relacionamento.
2. Conferir, em Integrações, que o espelho anda e que os alunos viram contatos (H3). Conferir que há um **WhatsApp por QR conectado** (sem ele a máquina pula tudo).
3. Ajustar os dias e o texto. **Ligar só quando o dono quiser** e, na primeira vez, com o modo teste (o envio vai para o destino de teste, nunca para o aluno).
4. No dia seguinte à primeira leitura, conferir em Máquinas os números (enviadas, puladas e o motivo) e abrir uma conversa criada pela máquina.

## 7. Rollback
- **Primeiro**, reverter o código (reverter o PR).
- **Depois**, aplicar `supabase/rollbacks/20261214000025_evo_ativos_sem_passagem.down.sql`: remove os gatilhos, as máquinas (e as execuções delas, por cascata), a coluna e volta a lista de tipos à da migration 21.
- Conversas, identidades de WhatsApp e mensagens que a máquina já tenha criado ou enviado **ficam** (são histórico do atendimento).

## 8. Riscos e limites (a decidir com o dono)
- **Primeira mensagem proativa pelo WhatsApp por QR a pessoas que nunca escreveram.** É o ponto de maior risco: banimento do número. Por isso: só alunos ativos, uma por ausência, 20 a 40 s entre mensagens, teto de 100 por dia, só no horário de funcionamento, só com a máquina ligada de propósito e sem enviar para quem já estava ausente quando ela foi ligada. O teto (100) e o intervalo são valores prudentes da decisão C8, para ajustar com a experiência.
- **Consentimento e aviso de privacidade:** a mensagem é do relacionamento da academia com o próprio aluno; a Naya **não** registra consentimento nem manda o aviso de privacidade na primeira conversa (isso só acontece quando o contato escreve primeiro). Quem pedir para sair (opt-out) nunca mais recebe. Vale o dono confirmar que o contrato com o aluno cobre esse contato.
- **Espelho desatualizado:** o espelho do EVO é renovado em voltas de 500 alunos por dia; numa academia grande, um aluno pode ter passado há poucos dias sem o espelho saber. Por isso só vale espelho atualizado nos últimos 7 dias; ainda assim, alguém que passou ontem pode receber a mensagem. Medir no piloto.
- **Aluno com mais de um registro no EVO** (duas filiais): vale a passagem mais recente das linhas ativas.
- **Conversa criada com a IA:** se o aluno responder, a Naya conversa como com qualquer contato. A resposta é tratada pelas regras de sempre.
- **Sem a máquina do WhatsApp oficial:** a primeira conversa nunca é aberta no WhatsApp oficial (exigiria modelo aprovado). Se o aluno só tem conversa no oficial e a janela de 24 h estiver fechada, a execução fica "fora da janela".
- Telas não conferidas no navegador (não há conector em produção).

## 9. O que precisa da sua autorização
1. Aplicar a migration 21 e depois a 25 em produção, com a pré e a pós-validação.
2. Mesclar o PR.
3. Confirmar o ponto da seção 8 sobre a primeira mensagem proativa (consentimento, teto e intervalo).
