# Plano de aplicação em produção: Campanhas com o canal e-mail (migration `20261214000023_campanha_email.sql`)

Fatia M1 do `docs/DESENHO_RADAR_CAMPANHAS.md`. Nada disto foi aplicado: tudo aqui precisa da autorização do dono.

**Depende do M2** (PR #237, migration `20261214000022`): a máquina da campanha guarda o público da campanha (lista pronta, filtro salvo, etiquetas ou todos), e só o código do M2 sabe ler esse formato. Mesclar e aplicar o M2 antes.

## 1. O que muda
**Banco (migration):**
- `campaigns.email_template_id`: o template do e-mail da campanha, da mesma empresa (chave composta de empresa criada pelo `add_tenant_keys`).
- `campaigns.channel` passa a aceitar só `whatsapp` e `email` (hoje todas as campanhas são `whatsapp`).
- `automations.campaign_id`: só para máquinas de e-mail marketing (`check`). Apagar a campanha apaga a máquina dela; campanha só se apaga em rascunho, que ainda não tem máquina.
- A função de validação das máquinas de e-mail passa a **não contar** as máquinas de campanha no limite de 20 ligadas por empresa. O resto da função é igual.

**Código:**
- **Campanhas:** a lista de campanhas deixa escolher WhatsApp ou E-mail ao começar. A campanha de e-mail tem 3 passos (Template do e-mail, Para quem, Disparo), sem arte. O texto e o assunto vêm do template do E-mail Marketing.
- **Disparo por e-mail:** a campanha confere o serviço de e-mail, o remetente da empresa, o template e se há alguém com e-mail válido; depois cria uma máquina de e-mail de uso único ligada a ela e deixa o motor do E-mail Marketing enviar (descadastro, horário de silêncio, teto diário e pausa entre e-mails de marketing valem como sempre). "Enviar agora" começa a rodada na hora; "Agendar" começa na data.
- **Cancelar** desliga a máquina da campanha e retira da fila os e-mails que ainda não saíram.
- **Resultado:** a campanha mostra quantos e-mails estão na fila, foram enviados, pulados (com motivo) ou não enviados.
- **Máquinas:** máquina de e-mail nova só pode ser **recorrente**. As que já eram de envio único continuam funcionando e editáveis como estão. As máquinas que as campanhas criam **não aparecem** no quadro de Máquinas.

## 2. Estado de produção (leitura de 28/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Campanhas | 3, todas `whatsapp` |
| Máquinas de e-mail | 3 (modos `agora` e `recorrente`) |
| MD5 da função `automations_validate_email_marketing` | `ccf0e9035a90cefe2d9d8dc913ff2b31` |

## 3. Ordem
1. Mesclar e aplicar o M2 (migration `...0022`).
2. Aplicar a migration `...0023` **antes** de mesclar este PR. O código novo lê `campaigns.email_template_id` e `automations.campaign_id`; sem as colunas, a lista de campanhas e o quadro de Máquinas quebrariam.
3. Mesclar o PR.

## 4. Antes de aplicar (somente leitura)
Repetir a consulta da seção 2 e conferir o `md5` da função (se mudou, refazer a migration a partir do texto novo). Conferir que as colunas ainda não existem.

## 5. Depois de aplicar (somente leitura)
- `campaigns.email_template_id` e `automations.campaign_id` existem; constraints `campaigns_channel_check` e `automations_campaign_check`; índice `automations_campaign_idx`; as chaves compostas `..._tenant`.
- A função de validação contém `new.campaign_id is null`.
- As 3 campanhas continuam `whatsapp`; as 3 máquinas de e-mail continuam como estavam.
- **Simulação em transação com rollback:** como superusuário, inserir uma campanha `email` e uma máquina de e-mail com `campaign_id`; conferir que a campanha com canal inválido é recusada.
- Contagem de policies e tabelas igual à anterior (nenhuma policy nem tabela nova).

## 6. Teste real (com a empresa piloto, depois)
Criar uma campanha de e-mail para um público pequeno (por exemplo, uma etiqueta com 2 contatos da equipe), disparar e conferir em E-mail Marketing que o e-mail saiu com remetente, logo e link de descadastro. Só com o remetente da empresa configurado.

## 7. Rollback
- **Primeiro**, reverter o código (reverter o PR).
- **Depois**, aplicar `supabase/rollbacks/20261214000023_campanha_email.down.sql`: devolve a função do limite como era e remove as colunas e os checks.
- As máquinas que campanhas já criaram **não são apagadas**: viram máquinas de e-mail comuns, de uso único, com o nome "Campanha: ...". Campanhas disparadas por e-mail ficam com `channel = 'email'` no histórico.

## 8. Riscos e limites
- **Remetente:** a campanha de e-mail só dispara com o remetente configurado e o serviço de e-mail ligado (a tela avisa e bloqueia o botão).
- **Quem tem só Marketing Digital** dispara campanhas de e-mail (a escrita da máquina é feita pelo servidor depois de conferir a permissão de campanhas), mas não vê nem edita remetente, logo e templates: isso continua em E-mail Marketing, que o menu de Marketing Digital já tem.
- **Estimativa:** o número de destinatários é uma estimativa na hora do disparo; o motor confere o público de novo quando a rodada começa e antes de cada envio.
- **Público grande:** cada rodada envia no máximo para os contatos mais recentes (limite do E-mail Marketing); a tela avisa.
- **Resultado detalhado por contato:** a tela da campanha mostra só os totais por situação. O detalhe por contato fica na página da máquina da campanha, que não aparece no quadro e ainda não tem link a partir da campanha; fica para uma próxima fatia se o dono quiser.
- Telas não conferidas logado no navegador.

## 9. O que precisa da sua autorização
1. Aplicar a migration `...0023` em produção, com a pré e a pós-validação.
2. Mesclar o PR (depois do M2).
