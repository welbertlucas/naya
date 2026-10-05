# O que falta: Naya (auditoria de 04/10/2026)
Marcadores: [ ] aberto, [~] em andamento, [x] feito. P0 = antes do piloto com dado real; P1 = antes de cobrar; P2 = depois.
Uso: leia só a linha do ID (grep -n "F05" docs/FALTA.md). Ao terminar, troque só o marcador e acrescente o hash do commit.
Base: auditoria do código e da aplicação na empresa de teste (dados fictícios). O fluxo ponta a ponta com IA e WhatsApp real ainda NÃO foi testado.

## Bloqueia o piloto (P0)
[ ] F02 P0 NPS: 12.205 envios para 41 contatos; demo-seed.sql NÃO explica sozinho (um envio por atendimento concluído, sem generate_series, ~100 atendimentos por execução, demo-seed.sql:229-257). Achar a origem (semente rodada várias vezes ou laço de reenvio) e confirmar que não há reenvio.
[ ] F03 P0 Segurança do banco: 75 funções SECURITY DEFINER; 24 sem revoke ou grant explícito nas migrações (inclusive set_ai_budget e update_client_details, que alteram dados); Advisors com 0 erros e 65 avisos (search_path mutável e execução por anônimo). can_access, has_perm, is_staff, my_perms, access_clients e perm_clients são usadas pelo RLS e devem continuar executáveis por authenticated. Revogar de PUBLIC e anon onde não precisa, conceder a authenticated, rodar os 21 testes de RLS. Confirmar no banco, porque pode haver revoke em bloco que o grep não achou.
[~] F04 P0 em andamento: Teto de IA 0 tratado como "sem limite" (reply-data.ts:40); o check do banco permite 0.
[ ] F05 P0 WhatsApp fora da janela de 24h: modelos aprovados da Meta não existem (automations.ts:472-477, maquinas-rules.ts:145-155); lembrete, confirmação, NPS, follow-up e aniversário falham. Decidir: (a) enviar modelos e submetê-los à Meta (prazo externo) ou (b) limitar à janela de 24h e avisar na tela. Corrigir o CLAUDE.md, que afirma o contrário.
[ ] F06 P0 Backup: o Supabase Free não tem. pg_dump cifrado por workflow, chave do backup e NAYA_SECRET guardadas fora do repo, restauração testada.
[ ] F07 P0 Monitor externo + /api/health/db (select leve, cache 30 a 60 s, limite por IP, alerta por e-mail). Hoje /api/health não consulta o banco.
[ ] F08 P0 Exclusão e anonimização de contato (LGPD): hoje só a memória do contato é apagável.
[ ] F09 P0 Chat do site sem Turnstile nem checagem de origem; limite por contato contornável trocando o id do visitante.
[ ] F10 P0 Nunca perder mensagem: áudio sem transcrição transfere para a equipe (core.ts, ~linha 142); nova tentativa em falhas temporárias da Meta e do Resend (hoje a Máquina marca "falhou" e perde). Pontos sem nova tentativa: automations.ts:389, :313, :495, :174 e o catch geral (:49); a origem do erro é deliverToChannel (core.ts:387); não há contador de tentativas.
[ ] F11 P0 /demo lê o banco no build com chave admin e não checa erro (src/app/demo/page.tsx); CI e Preview sem chaves reais.
[ ] F12 P0 Provar que Confirmação 24h e Lembrete 2h disparam: zero envios em 30 dias com 50 agendamentos. Causa provável: as duas Máquinas nascem desligadas (active=false, migrações 20261103000001:10 e 20261102000001:13) e o envio pula com "Máquina desligada" (automations.ts:333). Ligar só depois do F16, em empresa de teste, com um agendamento novo a mais de 24 h.
[ ] F13 P0 A IA generativa nunca foi usada (3 chaves salvas, nenhuma principal, custo US$ 0,00): rodar o roteiro a a g no Telegram com um provedor principal, teto diário maior que zero e dados fictícios. O dono executa.
[ ] F14 P0 WhatsApp real do piloto: hoje só "Conectado (exemplo)". Chip novo, app da Meta, número, webhook, limites de envio de empresa não verificada e monitor da qualidade do número (não existe). O dono faz os passos externos.
[ ] F15 P0 No DIA do piloto, por último: remover as TRÊS variáveis TEST_MODE_EMAIL, TEST_MODE_TELEGRAM_CHAT e TEST_MODE_WHATSAPP da Vercel (proteção ligada, não defeito). A TEST_MODE_WHATSAPP não existe hoje na Vercel.
[~] F16 P0 Modo de teste: tudo que sai passa por deliverToChannel (core.ts:423) ou sendEmail (email.ts:23), inclusive lembrete e confirmação (automations.ts:387). Brecha: a proteção só liga com TEST_MODE_EMAIL definido (test-mode.ts:9); sem ela, TEST_MODE_TELEGRAM_CHAT e TEST_MODE_WHATSAPP são ignoradas. O sendEmail injetado em questionnaire-send.ts:78 é o protegido (questionarios/actions.ts:156-158). Proposta: cada variável protege o seu canal de forma independente, e Preview e dev ligam o modo teste por padrão. Sem TEST_MODE_WHATSAPP o WhatsApp é bloqueado (comportamento seguro). Só depois disso ligar qualquer Máquina em empresa com contatos reais. Em andamento: PR tarefa/f16-modo-teste (fora de produção o modo é sempre ligado; cada TEST_MODE_* protege só o seu canal; log de uma linha por processo).

## Antes de cobrar (P1)
[ ] F01 P1 Resumo diário parado na empresa de teste: o envio exclui empresas demo (daily-summary-sender.ts:63); provavelmente esperado. O dono confirma clients.demo e summary_hour no banco. Corrigir o remetente fixo resumo@nayaia.ai na prévia (daily-summary-preview.tsx:18); o envio real usa RESEND_FROM.
[ ] F17 P1 A resposta da IA a quem acabou de escrever (core.ts:106-108) usa adapter.send direto e não passa pelo modo teste; um contato real que escreva para a empresa de teste recebe resposta de verdade.
[ ] F20 P1 Webhook do Resend para bounce e spam com lista de supressão (não existe rota).
[ ] F21 P1 Limite de e-mail: o código permite 500/dia por empresa; o Resend Free dá 100/dia e 3.000/mês para a plataforma toda. Limite global e aviso.
[ ] F22 P1 cost_owner ('company'|'platform') não existe; custo real dos embeddings (hoje 0); voz e tradução em dinheiro.
[ ] F23 P1 Auditoria do naya_staff; trava do MCP para demo=false; DNS rebinding em brain-data.ts:85-105.
[ ] F24 P1 Envio avulso de e-mail marketing para UM contato (menu E-mail Marketing), pedido do dono. Reusar sendEmail, rodapé e List-Unsubscribe, remetente da empresa e fila automation_runs; só contatos da empresa, has_perm no servidor, teste de isolamento; incluir botão "Enviar teste" (não existe). A D10 congelou novidades de e-mail marketing: decisão formal do dono antes de implementar.
[ ] F25 P1 Sobras de "atribuição por anúncio": coluna Origem: Anúncio, seção Anúncios em Relatórios, texto no resumo diário.
[ ] F26 P1 docs/decisoes.md em ~/naya com D0 a D19 e as remoções.
[ ] F27 P1 Deploy só com CI verde (o job de deploy usa variáveis reais, nunca chaves falsas), corrida entre push e "pronto" no concurrency do testes.yml, workflow_dispatch. O job de deploy do Actions precisa entregar VERCEL_ENV=production, senão a produção entra em modo teste e deixa de enviar.
[ ] F28 P1 lembrete.test.ts quebra em 01/12/2026 (relógio fixo); varredura +30/+60/+90 dias, só local.
[ ] F29 P1 Evals da IA em saúde e estética; lista de modelos homologados.
[ ] F30 P1 Rotação da NAYA_SECRET (versão v2) documentada.
[ ] F31 P1 Vercel Pro antes do piloto com dado real (Hobby veda uso comercial); Supabase Pro no 1º pagante.
[ ] F32 P1 Validades em UTC: indicacao/[code]/actions.ts:48 e campanhas/indicacoes/actions.ts:127.

## Depois (P2)
[ ] F40 P2 Máquinas: stop_when, cooldown_days, gatilho de aniversário, follow-up 1º/3º/7º dia como máquina de sistema; confirmar C.4 (modelos prontos).
[ ] F41 P2 Instagram e Messenger (só se o piloto pedir); gatilhos do Naya Connect.
[ ] F42 P2 DMARC mais rígido; MCP com OAuth; rótulo "estimativa" no consumo.
[ ] F43 P2 Docs desatualizados: FASE_C, ROADMAP_CRIADOR_DE_ARTES, domínio nayaia.ai no PLANO_NAYA.md.

## Feito (confirmado por código e tela na empresa de teste)
[x] Telegram e chat do site conectados; núcleo de conversas; Cérebro; simulador.
[x] Agenda; Máquinas de sistema e e-mail por passo; e-mail marketing; NPS; Pesquisas; Radar; Relatórios; Criador de Artes.
[x] Resend com domínio envio.naya.ia.br verificado (SPF e DKIM) e e-mail entregue; cron do Supabase com 4 jobs.
[x] Opt-out "SAIR" e aviso de privacidade; teste de RLS no CI (21 casos); MCP em uso.

## Obsoleto (removido do produto)
Aviso ao profissional por e-mail ao marcar, remarcar ou cancelar. Atribuição por anúncio.
