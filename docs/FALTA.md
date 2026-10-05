# O que falta: Naya (auditoria de 04/10/2026)
Marcadores: [ ] aberto, [~] em andamento, [x] feito. P0 = antes do piloto com dado real; P1 = antes de cobrar; P2 = depois.
Uso: leia só a linha do ID com grep -n "^\[.\] F05 " docs/FALTA.md (o espaço depois do ID evita pegar F05b). Ao terminar, troque só o marcador e acrescente o hash do commit.
Base: auditoria do código e da aplicação na empresa de teste (dados fictícios). O fluxo ponta a ponta com IA e WhatsApp real ainda NÃO foi testado.
Ordem sugerida: P0 em código: F05b com F10, depois F18 e F03 (o dono aplica a migração no banco). Em paralelo, o dono: D02, D03 e D04 (F12 e F13) e F14. Depois F06, F07 e F08. F15 só no dia do piloto. Em P1, F27 e F31 vêm antes do piloto com dado real.

## Bloqueia o piloto (P0)
[ ] F02 P0 NPS: 12.205 envios para 41 contatos; demo-seed.sql NÃO explica sozinho (um envio por atendimento concluído, sem generate_series, ~100 atendimentos por execução, demo-seed.sql:229-257). Achar a origem (semente rodada várias vezes ou laço de reenvio) e confirmar que não há reenvio.
[ ] F03 P0 Segurança do banco: 75 funções SECURITY DEFINER; 24 sem revoke ou grant explícito nas migrações (inclusive set_ai_budget e update_client_details, que alteram dados); Advisors com 0 erros e 65 avisos (search_path mutável e execução por anônimo). can_access, has_perm, is_staff, my_perms, access_clients e perm_clients são usadas pelo RLS e devem continuar executáveis por authenticated. Revogar de PUBLIC e anon onde não precisa, conceder a authenticated, rodar os 21 testes de RLS. Confirmar no banco, porque pode haver revoke em bloco que o grep não achou. A lista das funções usadas pelo RLS foi inferida pelos nomes: confirmar por grep nas políticas antes de revogar qualquer coisa.
[x] F04 P0 (b7cdfc7) Teto de IA 0 tratado como "sem limite" (reply-data.ts:40); o check do banco permite 0.
[ ] F05 P0 [decisão 05/10] WhatsApp fora da janela de 24h: modelos aprovados da Meta NÃO serão submetidos agora (pendência por decisão do dono). Vale a opção (b); ver F05b. Retomar o envio de modelos de utilidade (lembrete, confirmação, remarcação, cancelamento) quando o dono decidir; a categoria é decidida pela Meta e a aprovação leva de horas a dias. Código: automations.ts:472-477, maquinas-rules.ts:145-155. Corrigir o CLAUDE.md, que afirma suporte a modelos.
[ ] F05b P0 Fora da janela de 24h a Máquina não falha em silêncio: estado visível 'aguardando modelo' ou 'fora da janela' no histórico e na tela de Máquinas, com texto claro ao dono e sem nova tentativa inútil; junto com o F10.
[ ] F06 P0 Backup: o Supabase Free não tem. pg_dump cifrado por workflow, chave do backup e NAYA_SECRET guardadas fora do repo, restauração testada.
[ ] F07 P0 Monitor externo + /api/health/db (select leve, cache 30 a 60 s, limite por IP, alerta por e-mail). Hoje /api/health não consulta o banco. Serve também de batimento contra a pausa por inatividade do Supabase Free (a documentação não garante um número exato de requisições).
[ ] F08 P0 Exclusão e anonimização de contato (LGPD): hoje só a memória do contato é apagável.
[ ] F10 P0 Nunca perder mensagem: áudio sem transcrição transfere para a equipe (core.ts, ~linha 142); nova tentativa em falhas temporárias da Meta e do Resend (hoje a Máquina marca "falhou" e perde). Pontos sem nova tentativa: automations.ts:389, :313, :495, :174 e o catch geral (:49); a origem do erro é deliverToChannel (core.ts:387); não há contador de tentativas.
[ ] F12 P0 Provar que Confirmação 24h e Lembrete 2h disparam: zero envios em 30 dias com 50 agendamentos. Causa provável: as duas Máquinas nascem desligadas (active=false, migrações 20261103000001:10 e 20261102000001:13) e o envio pula com "Máquina desligada" (automations.ts:333). Ligar só depois do F16, em empresa de teste, com um agendamento novo a mais de 24 h. Atenção: o Telegram não tem janela de 24h; um teste pelo Telegram não prova o comportamento no WhatsApp, onde, fora da janela, a Máquina deve ficar 'fora da janela' (F05b).
[ ] F13 P0 A IA generativa nunca foi usada (3 chaves salvas, nenhuma principal, custo US$ 0,00): rodar o roteiro a a g no Telegram com um provedor principal, teto diário maior que zero e dados fictícios. O dono executa.
[ ] F14 P0 WhatsApp real do piloto: hoje só "Conectado (exemplo)". Chip novo, app da Meta, número, webhook, limites de envio de empresa não verificada e monitor da qualidade do número (não existe). O dono faz os passos externos.
[ ] F15 P0 No DIA do piloto, por último: remover as TRÊS variáveis TEST_MODE_EMAIL, TEST_MODE_TELEGRAM_CHAT e TEST_MODE_WHATSAPP da Vercel (proteção ligada, não defeito). A TEST_MODE_WHATSAPP não existe hoje na Vercel.
[~] F16 P0 Modo de teste: código na main (1ad48c6). Falta confirmar no painel da Vercel (Logs) a linha 'modo teste: ligado (ambiente: production)'; se vier 'outro', a VERCEL_ENV não chegou como produção: parar e investigar. Só então marcar [x]. Brecha restante: F17.
[ ] F18 P0 Preview e Development sem segredos de produção: o Preview tem SUPABASE_SECRET_KEY, NAYA_SECRET e RESEND_API_KEY (só nomes) e o Supabase Free tem 2 projetos (motriz e naya), então o Preview provavelmente aponta para o banco de produção. Com a /demo removida: Preview sem banco real e sem segredos; NAYA_SECRET própria em Preview e Dev; desenvolvimento no Supabase local (Docker). O dono altera as variáveis na Vercel. Cada PR gera um build de Preview que usa essas variáveis.

## Antes de cobrar (P1)
[ ] F01 P1 Resumo diário parado na empresa de teste: o envio exclui empresas demo (daily-summary-sender.ts:63); provavelmente esperado. O dono confirma clients.demo e summary_hour no banco. Corrigir o remetente fixo resumo@nayaia.ai na prévia (daily-summary-preview.tsx:18); o envio real usa RESEND_FROM.
[ ] F17 P1 A resposta da IA a quem acabou de escrever (core.ts:106-108) usa adapter.send direto e não passa pelo modo teste; um contato real que escreva para a empresa de teste recebe resposta de verdade.
[ ] F20 P1 Webhook do Resend para bounce e spam com lista de supressão (não existe rota).
[ ] F21 P1 Limite de e-mail: o código permite 500/dia por empresa; o Resend Free dá 100/dia e 3.000/mês para a plataforma toda. Limite global e aviso.
[ ] F22 P1 cost_owner ('company'|'platform') não existe; custo real dos embeddings (hoje 0); voz e tradução em dinheiro.
[ ] F23 P1 Auditoria do naya_staff; trava do MCP para demo=false; DNS rebinding em brain-data.ts:85-105.
[x] F24 P1 Envio de e-mail marketing para UM contato, concluído em 05/10/2026: envio individual (sem criar campanha nem Máquina), pela ficha do contato (Enviar E-mail) e por Marketing Digital → E-mail Marketing → Enviar a um contato, e "Enviar teste" (template ou texto em edição para um endereço digitado, com contato de referência opcional só para as variáveis). Reaproveita sendEmail, rodapé e descadastro, remetente da empresa e regras de opt-out; registro em email_individual_sends (kind individual/teste). O individual NÃO tem a janela de 3 dias nem horário silencioso (ação manual); mantém teto diário, opt-out, permissão automacoes e RLS. Teste não entra no histórico nem na frequência de marketing.
[ ] F25 P1 Sobras de "atribuição por anúncio": coluna Origem: Anúncio, seção Anúncios em Relatórios, texto no resumo diário.
[ ] F26 P1 docs/decisoes.md em ~/naya com D0 a D19, as remoções e as decisões de 05/10: teto de IA 0 = IA desligada (padrão de US$ 2 por dia; a empresa altera o teto); modelos aprovados da Meta adiados (F05); conexão não oficial do WhatsApp como opção do cliente (F44); Azure F0 mantido com ressalvas (região e transferência internacional, gatilho para o nível pago, disponibilidade). Hoje essas decisões vivem só no histórico das conversas.
[ ] F27 P1 Deploy só com CI verde (o job de deploy usa variáveis reais, nunca chaves falsas), corrida entre push e "pronto" no concurrency do testes.yml, workflow_dispatch. O job de deploy do Actions precisa entregar VERCEL_ENV=production, senão a produção entra em modo teste e deixa de enviar.
[ ] F28 P1 lembrete.test.ts quebra em 01/12/2026 (relógio fixo); varredura +30/+60/+90 dias, só local.
[ ] F29 P1 Evals da IA em saúde e estética; lista de modelos homologados.
[ ] F30 P1 Rotação da NAYA_SECRET (versão v2) documentada.
[ ] F31 P1 Vercel Pro antes do piloto com dado real (Hobby veda uso comercial); Supabase Pro no 1º pagante.
[ ] F32 P1 Validades em UTC: indicacao/[code]/actions.ts:48 e campanhas/indicacoes/actions.ts:127.
[ ] F44 P1 Conexão não oficial do WhatsApp, opção do cliente (decisão do dono de 05/10/2026; reverte 'nenhuma API não oficial'). Gateway: Evolution API (código aberto, uma instância por cliente pareada por QR; webhooks de mensagem e de conexão); a Naya não gera a conexão sozinha (a Vercel usa funções curtas e a conexão exige um processo sempre ligado). Fluxo: o cliente aceita o termo na tela, a Naya cria a instância no gateway, mostra o QR, o cliente escaneia em 'Aparelhos conectados', o gateway avisa por webhook, as mensagens entram no núcleo como qualquer canal e as respostas saem por REST. Requisitos: (1) ativação pelo próprio cliente, sem aprovação da equipe; gravar o aceite (quem, quando, versão do texto) e cada ativação e desativação; botão de desligar para emergências; em saúde e estética, aviso reforçado e confirmação digitada ('ENTENDI'); (2) adaptador de canal de gateway HTTP compatível com a API Evolution, por skill novo-adaptador-canal; sem janela de 24h e sem modelos; (3) credenciais (URL, token da instância, segredo do webhook) cifradas (AES-GCM com NAYA_SECRET, versionado, por client_id, nunca em log); a chave de administração do gateway só no servidor da Naya; (4) webhook autenticado por segredo por empresa em cabeçalho (nunca na URL), com deduplicação pelo id externo; (5) ignorar grupos, status e conversas fora do atendimento; não gravar além do necessário (LGPD); (6) por padrão só responde a quem escreveu, sem envio em massa, com limite por minuto e opt-out; (7) alerta por e-mail quando a sessão cair, com orientação para reconectar; (8) nunca instalar pacotes 'anti-ban' nem de origem duvidosa; versões fixas; confirmar a licença antes de oferecer; (9) interface de gerenciamento do gateway nunca aberta à internet; backup do volume das sessões; (10) primeiro teste só com chip dedicado, nunca com o número principal de um negócio. HOSPEDAGEM: decisão pendente (depende de quantos clientes o dono espera). Teste: Evolution em Docker no Mac. Primeiros clientes: Oracle Cloud Always Free (confirmar termos atuais), como recurso experimental. Depois: servidor pequeno pago, compartilhado, exceção da D0 (a Naya paga; custo da plataforma). Alternativa: 'traga seu gateway' (o cliente contrata o fornecedor e informa URL e token). Planos gratuitos que dormem (Render, Koyeb) não servem. Não é bloqueio do piloto.
[ ] F45 P1 Custo da Meta: desde 01/10/2026, segundo fontes de terceiros, respostas livres e modelos de utilidade dentro da janela passam a ser cobrados por mensagem, com franquia mensal por número. Confirmar a tabela em reais na página oficial da Meta; mostrar ao cliente como estimativa (a conta do WhatsApp é do cliente, D0) e usar no argumento de venda.
[ ] F46 P1 Jurídico: termos de uso, política de privacidade completa, acordo de tratamento de dados (a Naya é operadora; provedores de IA, Azure e o gateway são suboperadores), aceite da conexão não oficial e responsabilidade pelo número do cliente. Levar ao advogado junto com a titularidade do Motriz. Incluir a região do recurso Azure e a transferência internacional de dados (provedores de IA e Azure).

## Depois (P2)
[ ] F40 P2 Máquinas: stop_when, cooldown_days, gatilho de aniversário, follow-up 1º/3º/7º dia como máquina de sistema; confirmar C.4 (modelos prontos).
[ ] F41 P2 Instagram e Messenger (só se o piloto pedir); gatilhos do Naya Connect.
[ ] F42 P2 DMARC mais rígido; MCP com OAuth; rótulo "estimativa" no consumo.
[ ] F43 P2 Docs desatualizados: FASE_C, ROADMAP_CRIADOR_DE_ARTES, domínio nayaia.ai no PLANO_NAYA.md.

## Pendências do dono (não são código)
D01 Titularidade do Motriz: parecer escrito antes de cobrar (leva os repositórios motriz, worldgym-investidores e naya-site e o fato de o projeto naya estar na organização Motriz do Supabase; confirmar que nada veio de dados, credenciais ou arquivos da World Gym ou do EVO).
D02 Confirmar o log 'modo teste' na Vercel (F16).
D03 Rodar as 3 consultas SQL (empresa de teste é demo? envios de NPS por dia; Máquinas ativas?) para fechar F01, F02, F12.
D04 Testar o F04 na empresa de teste e rodar o roteiro do celular (F13) com teto maior que zero, chave de nível pago e dados fictícios; SAIR por último.
D05 Gatilhos de planos pagos: Vercel Pro antes do piloto com dado real ou do 1º pagante; Supabase Pro no 1º pagante; Resend perto de 70 e-mails por dia por uma semana; Azure no 2º cliente ou 70% da cota por dois meses; GitHub se o CI esgotar os minutos.
D06 Decidir se reabre a D10 para o envio avulso de e-mail (F24).
D07 Revogar o token ghp_ do GitHub, se ainda não foi feito.
D08 Decidir a hospedagem do gateway (F44).

## Feito (confirmado por código e tela na empresa de teste)
[x] Telegram conectado; núcleo de conversas; Cérebro; simulador.
[x] Chat do site removido do projeto em 05/10/2026 (código, dados e CHECK de channels.kind; PR #10); F09 e F11 resolvidos por remoção.
[x] Agenda; Máquinas de sistema e e-mail por passo; e-mail marketing; NPS; Pesquisas; Radar; Relatórios; Criador de Artes.
[x] Resend com domínio envio.naya.ia.br verificado (SPF e DKIM) e e-mail entregue; cron do Supabase com 4 jobs.
[x] Opt-out "SAIR" e aviso de privacidade; teste de RLS no CI (21 casos); MCP em uso.

### Engenharia (com commit)
[x] Teste do resumo diário com fuso UTC e anticolisão (b5e2d54). [x] CI com cancelamento, paths-ignore, timeouts e permissões (19a3d53). [x] CLAUDE.md curto, skills, hook e settings (0f26f9d). [x] PLANO_BOT.md renomeado para PLANO_NAYA.md (e4461ac). [x] Backlog verificado (2c6e62c). [x] F16 código (1ad48c6). [x] F04 código (b7cdfc7).

## Obsoleto (removido do produto)
Aviso ao profissional por e-mail ao marcar, remarcar ou cancelar. Atribuição por anúncio.
