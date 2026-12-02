# CONTEXTO DO PROJETO NAYA.IA (estado em 05/10/2026)

## 0. Como usar este arquivo
- Para quem: ChatGPT (planejador e revisor) e Claude Code (executor). Nenhum dos dois enxerga as conversas anteriores; este arquivo as substitui.
- No Claude Code: salvar como docs/CONTEXTO.md em ~/Segundo Cérebro/Projetos/naya. NUNCA importar inteiro (nada de @docs/CONTEXTO.md no CLAUDE.md). Ler só a seção necessária: grep -n "^## " docs/CONTEXTO.md.
- Fonte da verdade do backlog: docs/FALTA.md no repositório. A seção 6 abaixo pode estar à frente dele, porque decisões de 05/10 ainda não foram mergeadas (ver seção 5).
- Legenda: [C] confirmado no código, na tela ou na documentação oficial; [T] fonte de terceiros (confirmar no oficial); [E] estimativa ou inferência.
- Este arquivo não contém chaves, tokens nem dados de clientes. Nunca cole segredos em nenhum chat.

## 1. O que é a Naya
- Atendente de IA omnicanal para negócios de serviço (academias, estúdios, clínicas, estéticas, salões). Atende, agenda, faz follow-up e presta contas ao dono.
- Sistema no ar em app.naya.ia.br, SEM nenhum cliente real ainda (só dados de teste e uma empresa demo).
- Domínios: www.naya.ia.br = site institucional (outro repositório, naya-site); naya.ia.br = redirecionamento; app.naya.ia.br = aplicação; envio.naya.ia.br = envio de e-mail (Resend, domínio verificado, SPF e DKIM [C]).
- Piloto planejado: no estúdio de personal do dono, com chip de WhatsApp dedicado, pela conexão NÃO oficial (ver seção 3).
- Expectativa comercial: de 10 a 20 clientes no primeiro ano, a maioria na conexão não oficial.
- Recursos do dono: poucos. Meta de custo: gratuito sempre que os termos permitirem (regra "free-first", seção 3).

## 2. Arquitetura e estado técnico
Repositórios e pastas
- welbertlucas/naya (privado) = o sistema. Pasta local REAL: ~/Segundo Cérebro/Projetos/naya. Abrir o Claude Code SEMPRE dentro de ~/Segundo Cérebro/Projetos/naya.
- ~/Projetos/naya = rascunho antigo (docs fatiados, primeira versão das skills). Pode ser arquivada; não é a fonte de nada.
- Outros repositórios na conta: naya-site (institucional), motriz (outro produto do dono, parte do código foi portado para a Naya), worldgym-investidores. O projeto Supabase "naya" está numa organização chamada "Motriz". Levar isso ao advogado (D01).
- ~/.naya-secrets/naya-producao.env = cópia do ambiente de PRODUÇÃO (vinda de um vercel env pull). Fica FORA do projeto, permissão 600. Nunca ler, nunca colar, nunca recriar .env.local de produção dentro de ~/Segundo Cérebro/Projetos/naya.

Stack [C]
- Next.js 16 (App Router, TypeScript, React 19) na Vercel (região gru1, plano Hobby). AI SDK da Vercel. Resend para e-mail. Vitest para testes.
- Supabase (plano Free, região sa-east-1, 2 projetos: motriz e naya): Postgres, Auth, RLS, Storage, pgvector, pg_cron, pg_net, Vault. Sem backup no plano Free.
- ~31 mil linhas de TypeScript; 82 tabelas, todas com RLS; 75 migrações; testes: ~630 unitários (80 arquivos) e 361 de integração (27 arquivos).
- Testes de banco: PGlite local; Supabase completo no GitHub Actions. Fuso dos testes de integração fixado em UTC.

Convenções do código
- Banco e código em inglês; interface em português. Glossário: empresa = client (client_id); contato = contact; canal = channel.
- Toda tabela tem client_id e RLS. Funções do RLS: can_access(target uuid), has_perm(target uuid, perm text), is_staff(); são SECURITY DEFINER por desenho.
- Migrações: nome com CONTADOR, não data real. Última existente: 20261204000001. Próxima: 20261205000001_<nome>.sql, criada À MÃO. Nunca supabase migration new sem renomear. Nunca editar migração aplicada. O DONO aplica migrações no banco da nuvem (SQL Editor do Supabase); o Claude Code nunca roda supabase link, db push nem vercel pull.
- pending_actions = fila de APROVAÇÃO de escritas (agendar, desmarcar) pedidas pelo MCP ou pelo assistente. NÃO é fila de reprocessamento de falhas (essa não existe).
- client_id vem sempre do servidor (sessão, canal, credencial), nunca do payload, do navegador nem da IA. service_role (src/lib/supabase/admin.ts) só em código de servidor, sempre filtrando client_id. Ferramentas da IA não recebem ids de identidade.

Peças principais (arquivos) [C]
- src/lib/core.ts: handleInbound (deduplicação pelo índice unique(channel_id, external_id) em messages), deliverToChannel (aplica o modo teste), channelAuth (lê a tabela secrets). src/lib/channels/ = adaptadores (adapter.ts, registry.ts); canal novo = um arquivo + uma linha no registro.
- src/lib/secrets.ts: AES-256-GCM, formato "v1.iv.tag.dados", chave NAYA_SECRET. Sem rotação ainda.
- src/lib/test-mode.ts: modo teste (F16, na main).
- src/lib/ai.ts, ai-prompt.ts, ai-budget.ts (F04), reply-data.ts: IA por empresa, plano B, custo em ai_usage (estimativa).
- src/lib/automations.ts e maquinas-rules.ts: Máquinas (automações). brain-search.ts e brain-data.ts: Cérebro (base de conhecimento, busca híbrida com pgvector). daily-summary-sender.ts: resumo diário por e-mail.
- Webhooks: src/app/api/webhooks/ (telegram e whatsapp; WhatsApp oficial valida assinatura X-Hub-Signature-256 e usa after() para processar depois de responder 200).
- MCP da Naya: URL com token por pessoa; escritas passam por pending_actions.

O que já existe como produto [C, na empresa de teste]
- Canais conectados DE VERDADE: Telegram (@NayaIABot) e chat do site. WhatsApp e Instagram aparecem como "Conectado (exemplo)". Instagram: sem adaptador. WhatsApp oficial: código existe, nunca ligado a número real.
- Núcleo de conversas, Cérebro (FAQ, documentos, aprendizado), simulador, agenda própria (trava de horário duplo no Postgres, profissionais, página pública), Máquinas de sistema (lembrete 2h, confirmação 24h, falta, encerramento, NPS, pesquisa) e personalizadas, e-mail marketing, NPS, Pesquisas, Radar, Relatórios, Criador de Artes (integrado há bastante tempo), painel multiempresa com permissões, MCP, opt-out "SAIR", aviso de privacidade, resumo diário por e-mail, teste de RLS no CI (21 casos).
- IA generativa NUNCA foi usada de verdade (3 chaves salvas, nenhuma marcada como principal, custo US$ 0,00). Sem chave principal, a conversa responde só pelo Cérebro e pelo menu.

Variáveis de ambiente (SÓ NOMES) [C]
- Vercel Production: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY, NAYA_SECRET, CRON_SECRET, META_APP_SECRET, GOOGLE_EMBEDDING_KEY, AZURE_SPEECH_KEY/REGION, AZURE_TRANSLATOR_KEY/REGION, RESEND_API_KEY, RESEND_FROM, EMAIL_SHARED_DOMAIN, EMAIL_ALLOWED_FROM_DOMAINS, NEXT_PUBLIC_SITE_URL, TEST_MODE_EMAIL, TEST_MODE_TELEGRAM_CHAT. TEST_MODE_WHATSAPP NÃO existe.
- Preview tem (RISCO, F18): SUPABASE_SECRET_KEY, NAYA_SECRET, RESEND_API_KEY, NEXT_PUBLIC_SUPABASE_URL/PUBLISHABLE_KEY, NEXT_PUBLIC_SITE_URL. Development tem SUPABASE_SECRET_KEY e NAYA_SECRET. Provavelmente apontam para o MESMO banco da produção (só há um projeto Naya).
- Não existem chaves de IA nem tokens de Telegram/WhatsApp na Vercel (ficam por empresa, cifradas no banco).
- .env.test.example: só valores FALSOS (verify roda em ambiente limpo: env -i PATH HOME e esse arquivo).

CI e deploy [C]
- .github/workflows/testes.yml: job "unit" (lint, build, unitários e integração em PGlite) e job "supabase" (isolamento no Supabase completo; roda no push da main e em PR que NÃO é rascunho). Concurrency cancela execuções antigas SÓ em PR. paths-ignore: **/*.md e docs/** (PR só de .md não roda CI). timeout 15 min, permissões contents: read.
- Deploy HOJE: todo push na main vai direto para produção pela integração da Vercel, mesmo com CI vermelho (F27 vai mudar isso).
- Corrida conhecida: push e "marcar como pronto" no mesmo segundo fazem a execução do "pronto" ser cancelada e o job pesado sair como Skipped. Regra: marcar como pronto, esperar o CI inteiro, confirmar o job pesado como Success.
- GitHub Free: uso de Actions em outubro ~US$ 4,03 de US$ 16 incluídos; orçamentos de US$ 0 com "stop usage".

Ambiente do Claude Code [C]
- Modelo padrão: Sonnet 5.5. Base de contexto ~33 mil tokens. Plugin da Vercel e conectores (Supabase, Naya.ia, Canva, Claude Docs, claude-in-chrome) DESLIGADOS por padrão; ligar só com autorização e desligar depois.
- ~/Segundo Cérebro/Projetos/naya/CLAUDE.md curto (~3 mil tokens) + 3 skills (nova-tabela-rls, novo-adaptador-canal, nova-ferramenta-ia) + hook de eslint nos arquivos alterados + .claude/settings.json que bloqueia leitura de .env*, .vercel, supabase/.temp, .next e package-lock.json. Global: ~/.claude/settings.json com 15 regras deny de .env, .vercel e supabase/.temp (inclui ~/Segundo Cérebro/Projetos/naya).
- Bloqueio de leitura NÃO impede "cat .env" pelo terminal: ler cada comando de Bash antes de aprovar.

## 3. Decisões tomadas (prevalecem sobre qualquer texto antigo)
Dinheiro e IA
- D0: cada empresa usa as PRÓPRIAS credenciais de IA (Claude, OpenAI, Gemini), cifradas e isoladas por client_id; a EMPRESA paga o provedor; a Naya não paga nem repassa. Consumo em ai_usage é ESTIMATIVA. A Naya cobra implantação + mensalidade pelo software, sem IA incluída. Cobrança automática só depois de clientes pagantes.
- Exceções que a NAYA paga: embeddings do Cérebro (gemini-embedding-001, 1536 dimensões, chave paga da plataforma, projeto Google Cloud com faturamento) e Azure voz/tradução (plano gratuito F0, ATIVO em produção; só muda por decisão específica do dono). Ressalvas do Azure: região e transferência internacional; gatilho para o nível pago (2º cliente, ou 70% da cota por 2 meses); confirmar disponibilidade. Planejado, AINDA NÃO EXISTE: campo cost_owner ('company'|'platform').
- D6: nenhum dado real em provedor de nível gratuito que use o conteúdo para melhorar produtos (ex.: Gemini gratuito). Bloqueio no código previsto (F-D6, pelo VERCEL_ENV).
- D15: lista de modelos homologados, testada contra os guardrails; o plano B só troca entre eles (ainda não feito).
- D17: o consumo mostrado ao cliente leva o rótulo "estimativa" (ainda não feito).
- Teto diário de IA (F04, feito): é da EMPRESA (ela altera; máximo US$ 1.000/dia); padrão US$ 2 (200 centavos); valor 0 = IA DESLIGADA (nunca "sem limite"); sem configuração = padrão; falha de leitura do gasto = IA não responde.
- "Free-first" até o 1º cliente pagante: um serviço gratuito só vale se (1) apenas limita a quantidade e (2) os termos permitem uso comercial com dado real e não usam o conteúdo para melhorar produtos. Gatilhos para pagar: Vercel Pro antes do piloto com dado real ou do 1º pagante (Hobby veda uso comercial); Supabase Pro no 1º pagante; Resend perto de 70 e-mails/dia por uma semana; Azure no 2º cliente; GitHub se o CI esgotar os minutos. O dono decidiu não assinar nada por enquanto.

Escopo
- REMOVIDOS do produto: aviso ao profissional por e-mail (marca/remarca/cancela) e atribuição por anúncio (sobram restos na interface: F25).
- D10: novidades de e-mail marketing congeladas até o piloto; só entra o que o piloto exige. Funcionalidade pedida pelo dono: ENVIO AVULSO de e-mail marketing para UM contato pelo menu E-mail Marketing (F24); depende de o dono reabrir a D10.
- Instagram e Messenger: só se o piloto pedir (P2). Discord fora do roadmap (exige processo sempre ligado). Google Agenda descartado; agenda própria é a fonte da verdade.
- App secret da Meta: um só da plataforma; reavaliar na Fase 2 (Tech Provider vs app por cliente).
- D18 (MCP): o dono usa a própria assinatura de Claude ou ChatGPT; a Naya não paga a inferência. Em produção: OAuth por usuário, empresa derivada da credencial, leitura por padrão, escrita só com confirmação. A URL com token é só para uso interno. MCP desligado para dados reais (demo=false) até existir OAuth.

WhatsApp (decisões de 05/10)
- Modelos aprovados da Meta (templates) para mensagens fora da janela de 24h: NÃO submeter agora; pendência por decisão do dono (F05). Fora da janela o código hoje só adia ou falha; o CLAUDE.md antigo afirmava suporte e está errado.
- Custo da Meta [T]: desde 01/10/2026, respostas livres e modelos de utilidade dentro da janela passam a ser cobrados por mensagem, com franquia mensal por número (~1.000 mensagens de serviço; valores em reais a confirmar na página oficial). A conta do WhatsApp é do CLIENTE.
- Conexão NÃO oficial (QR code, via gateway) = OPÇÃO do cliente e via do PILOTO. Reverte a regra antiga "nenhuma API não oficial". O dono conhece os riscos (banimento do número, violação dos termos do WhatsApp, instabilidade, sem suporte).
- Ativação pelo PRÓPRIO cliente, na tela, sem aprovação da equipe. Aceite obrigatório e registrado (quem, quando, versão do texto). A equipe mantém botão de desligar para emergências. Em saúde e estética: aviso reforçado e confirmação digitada ("ENTENDI"). Chip dedicado, nunca o número principal de um negócio.
- Gateway: Evolution API é a PRIMEIRA CANDIDATA (não uma certeza). A Naya hospeda um gateway multi-instância (uma instância por empresa), servidor pequeno PAGO e compartilhado a partir do 1º cliente externo; custo fixo embutido na mensalidade (custo da plataforma, exceção da D0). Piloto: Oracle Cloud Always Free (se a conta permitir) ou Docker local. Planos grátis que dormem (Render, Koyeb) NÃO servem; Fly.io não tem plano grátis. "Traga seu gateway" (cliente contrata e informa URL e token) = opção avançada futura.
- Desenho com DRIVER intercambiável: a Evolution fica atrás de uma interface da Naya; nada do formato dela vaza para o núcleo nem para o banco; histórico de conversas só no banco da Naya; testes de contrato; trocar de gateway = cliente a cliente, re-pareando o QR.
- Licença da Evolution API [C]: Apache 2.0 com condições adicionais (não remover logo/direito autoral dos componentes de frontend; exibir aviso claro, dentro do sistema, de que a Evolution é usada, mesmo em software fechado). Uma cópia antiga tinha cláusula contra ambiente multiempresa sem autorização escrita. A VERSÃO 2.4.x EXIGE ATIVAÇÃO de cada instância no servidor de licenciamento da Evolution Foundation (503 LICENSE_REQUIRED até ativar); preço e comportamento se o servidor deles cair: NÃO CONFIRMADOS. O Evolution Go (outro motor deles) também tem licenciamento com heartbeat. A última versão estável confirmada foi a 2.3.7 (05/12/2025, imagem evoapicloud/evolution-api, fixar SEMPRE por digest, nunca "latest"; sem correções futuras; usa Baileys 7.0.0-rc.9). Há relato de uma tag 2.4.0 final: reconferir as tags do Docker Hub.
- Alternativas a comparar antes da Fase B: WAHA, WPPConnect, camada própria sobre Baileys, fornecedores pagos em nuvem (ex.: Z-API). Nunca instalar pacotes "anti-ban" nem de origem duvidosa (há relato de pacote popular roubando sessões).

## 4. O que já foi feito (com commits na main)
- b5e2d54: teste do resumo diário corrigido (fixture com data fixa 2000-01-01; fuso UTC nos testes de integração; teste anticolisão; mutação provada).
- 19a3d53: CI (concurrency só em PR, paths-ignore de .md e docs, ready_for_review, timeout 15, permissões mínimas).
- 0f26f9d: CLAUDE.md curto, 3 skills, hook eslint, settings do projeto, .env.test.example com valores falsos (verify roda em ambiente limpo).
- e4461ac: PLANO_BOT.md renomeado para PLANO_NAYA.md.
- 2c6e62c: docs/FALTA.md (backlog verificado) + linha no CLAUDE.md.
- 1ad48c6: F16 (código): modo de teste LIGADO por padrão fora de produção (VERCEL_ENV diferente de "production", inclusive ausente); em produção qualquer TEST_MODE_* liga o modo, cada variável protege só o seu canal; sem destino de teste o canal é bloqueado; log de uma linha "modo teste: ligado/desligado (ambiente: ...)", sem valores.
- b7cdfc7 e 2d46eb1: F04: teto de IA (0 = desligada), função única em src/lib/ai-budget.ts, formulário não grava 0 sem querer (vazio, inválido e negativo mantêm o valor; aceita "1,50"), mensagens "IA desligada" distintas de "limite atingido", sem migração. FALTA.md marca F04 como [x].
- Auditoria de 04/10 (código + aplicação na empresa de teste + Resend + Supabase) feita; Resend funcionando (e-mail entregue); cron do Supabase com 4 jobs.

## 5. Em andamento agora
Documentação (PRs só de .md; o CI de testes não roda)
- PR #9 (branch docs/falta-final, commit 085004a): ajustes no FALTA.md. Em rascunho; falta ler a aba Files changed e fazer o squash.
- A fazer em seguida, num PR consolidado (docs/falta-gateway): F44, F47, F48, F46 e F14 em P0; F05/F05b em P1 ("só afeta o canal oficial"); D08 decidido; F17 com nota do chip dedicado; linha "Ordem sugerida".
- PR pequeno: trocar as frases "nenhuma API não oficial" em CLAUDE.md:32 e PLANO_NAYA.md:287 por "duas vias: oficial (Meta) e não oficial via gateway (opção do cliente e via do piloto; F44, AINDA NÃO implementada; não escrever código sem aprovação)", e CLAUDE.md:25 por "modelos aprovados da Meta fora da janela não existem hoje; ver F05".

F44 (conexão não oficial): fase de DESENHO, sem código
- Proposta v2 aprovada com ajustes: 2 tabelas novas (gateway_instances e gateway_events; o aceite é um evento) + CHECK de channels.kind ('whatsapp_gateway') + coluna conversations.handoff_source; contact_identities reaproveitada; limites contados em messages; credenciais cifradas em secrets; webhook /api/webhooks/gateway/[id] com segredo em CABEÇALHO (nunca na URL), comparação em tempo constante, conferência instância x payload, corpo máx. 256 KB, 30 mensagens/min por instância; QR tratado como senha (no-store, nunca gravado nem logado); token da instância no dia a dia e chave de administração só para criar e apagar; mensagens sem texto nunca descartadas; mensagem enviada pelo celular da empresa (fromMe) vira "equipe" e pausa a IA (padrão 120 min); proteção contra banimento (só responde a quem escreveu, limites conservadores, ritmo humano, proativas só para quem escreveu); exposição por Caddy + subdomínio (gw.naya.ia.br, a confirmar onde o DNS é gerenciado).
- Ordem de tarefas: T-1 ensaio local; T-2 DECISÃO DO GATEWAY (antes da Fase B); T0 decisões e regras; T1 licença; T2 cifra v2 em secrets.ts; T3 migração + RLS (o dono aplica); T4 F17 + modo teste para a família whatsapp; T5 interface de driver + testes de contrato; T6 driver Evolution 2.3.7 (só Fase A); T7 adaptador + guarda de envio; T8 rota do webhook; T9 criação da instância à mão; T10 ensaio ponta a ponta em modo teste. Fase B (clientes reais): telas e aceite, botão da equipe, monitor e alertas, máquinas proativas, operação (servidor, Caddy, backup restaurado), licença confirmada por escrito, parecer jurídico.
- Em curso: pedido de v3 (reconferir tags do Docker Hub, pesquisar a licença da 2.4, comparar gateways em /tmp/naya-gateways.md, incluir o T-2). Roteiro do ensaio (/tmp/naya-f44-ensaio.md) revisado; ajustes pedidos: dividir em 2 dias (≤ 40 mensagens/dia), mídia em outro dia, g2 pode falhar com armazenamento desligado, QR é senha, pontos de parada. O ensaio AINDA NÃO FOI RODADO.
- E-mail à Evolution Foundation (licença, preço da 2.4, dependência do servidor de licenciamento, ativação sem tela, aviso de uso, suporte da 2.3.7): AINDA NÃO ENVIADO.

## 6. O que falta fazer (backlog; IDs de docs/FALTA.md)
P0 — antes do piloto com dado real
- F44 Conexão não oficial (seção 5). F48 licença da Evolution. F47 contingência do gateway (backup do volume de sessões, monitor, alerta por e-mail, recuperação, rota de saída para o oficial). F46 jurídico (termos, aceite, responsabilidade pelo número do cliente, acordo de tratamento de dados; operadora = Naya; suboperadores = provedores de IA, Azure, gateway) ANTES do 1º cliente com a opção.
- F10 Nunca perder mensagem: áudio sem transcrição transfere para a equipe (core.ts ~linha 142); nova tentativa em falhas temporárias (hoje automations.ts:389, :313, :495, :174 e o catch geral :49 marcam "falhou" e perdem; origem em deliverToChannel core.ts:387). F05b junto (estado visível "fora da janela"; vale só para o canal oficial).
- F11 /demo lê o banco no build com chave admin e não checa erro (vira 404 em silêncio com chave falsa); CI e Preview sem chaves reais. F18 Preview/Dev sem segredos de produção, NAYA_SECRET própria em Preview e Dev, desenvolvimento no Supabase local (Docker); o dono altera as variáveis na Vercel.
- F03 Segurança do banco: 75 funções SECURITY DEFINER, 24 sem revoke/grant explícito (inclui set_ai_budget e update_client_details); Advisors com 0 erros e 65 avisos. Revogar de PUBLIC e anon onde não precisa, conceder a authenticated; CONFIRMAR por grep nas políticas quais funções o RLS usa antes de revogar; rodar os 21 testes de RLS; o dono aplica a migração.
- F06 Backup (pg_dump cifrado por workflow; chave do backup e NAYA_SECRET guardadas fora do repo; restauração testada). F07 monitor externo + /api/health/db (select leve, cache 30-60 s, limite por IP; serve de batimento contra a pausa do Supabase Free). F08 exclusão e anonimização de contato (LGPD). F09 Turnstile e domínios no chat do site.
- F12 Máquinas Confirmação 24h e Lembrete 2h nascem DESLIGADAS (active=false); ligar só depois do F16 e provar com agendamento novo a mais de 24 h (o Telegram não tem janela de 24h: não prova o WhatsApp). F13 rodar o roteiro da IA no Telegram com um provedor principal. F14 piloto: chip dedicado, Fase A (dono + poucos testadores consentidos) e Fase B (clientes do estúdio, só depois de F03, F08, F11, F18, F06, F46). F15 NO DIA DO PILOTO, por último: remover as TRÊS variáveis TEST_MODE_*. F16 confirmar o log na Vercel. F02 NPS: 12.205 envios para 41 contatos, seed não explica sozinho (checar laço de reenvio).
P1 — antes de cobrar
- F01 resumo diário parado na empresa de teste (provavelmente esperado: o envio exclui empresas demo, daily-summary-sender.ts:63); remetente fixo resumo@nayaia.ai na prévia. F05 modelos da Meta (adiado). F17 resposta direta da IA (core.ts:106-108) não passa pelo modo teste. F20 webhook do Resend (bounce e spam). F21 limite de e-mail (código permite 500/dia; Resend Free dá 100/dia e 3.000/mês). F22 cost_owner e custos reais de embeddings, voz e tradução. F23 auditoria do naya_staff, trava do MCP, DNS rebinding em brain-data.ts. F24 envio avulso de e-mail (depende da D10). F25 sobras de "atribuição por anúncio". F26 docs/decisoes.md com D0 a D19 e as decisões de 05/10. F27 deploy só com CI verde (job de deploy com variáveis REAIS, VERCEL_ENV=production, workflow_dispatch, corrida do concurrency). F28 lembrete.test.ts quebra em 01/12/2026 (relógio fixo; varredura +30/+60/+90 dias, só local). F29 evals da IA em saúde e estética + modelos homologados. F30 rotação da NAYA_SECRET (v2). F31 Vercel Pro / Supabase Pro nos gatilhos. F32 validades em UTC (indicacao/[code]/actions.ts:48; campanhas/indicacoes/actions.ts:127). F45 custo da Meta (confirmar a tabela em reais).
P2 — depois
- F40 Máquinas: stop_when, cooldown_days, aniversário, follow-up 1º/3º/7º dia como máquina de sistema. F41 Instagram e Messenger. F42 DMARC mais rígido, MCP com OAuth, rótulo "estimativa". F43 docs desatualizados.
Ordem sugerida (código)
1) Em paralelo e independentes do gateway: F10 (+F05b), F11 e F18, F03, F28 (prazo 01/12). 2) F44: e-mail à Fundação, v3, comparação, ensaio T-1, decisão T-2, Fase A. 3) F06, F07, F08, F09, F27, F31. 4) Fase B do F44 e F46 antes de clientes reais. 5) F15 só no dia do piloto.

## 7. Pendências que dependem SÓ do dono (não são código)
- D01 Titularidade do código do Motriz: parecer por escrito antes de cobrar (inclui os repositórios motriz, worldgym-investidores, naya-site; confirmar que nada veio de dados, credenciais ou arquivos da World Gym ou do EVO). Leitura do contrato de trabalho e advogado de propriedade intelectual.
- D02 Painel da Vercel > Logs: procurar "modo teste". Esperado: "ligado (ambiente: production)". Se disser "outro", parar e investigar (VERCEL_ENV não chegou).
- D03 Três consultas SQL só de leitura no SQL Editor do Supabase (a empresa de teste é demo? envios de automation_runs por dia (laço?); Máquinas ativas?). Não colar dados pessoais.
- D04 Testar o F04 na empresa de teste (teto 0, campo vazio, teto US$ 1 com provedor principal e chave de nível pago) e rodar o roteiro do celular pelo Telegram, com dados fictícios; deixar o "SAIR" por último.
- D05 Gatilhos de planos pagos (seção 3). D06 Reabrir ou não a D10 para o envio avulso de e-mail (F24). D07 Revogar o token ghp_ do GitHub, se ainda não foi feito (github.com/settings/tokens). D08 Hospedagem do gateway: decidida (servidor pequeno pago e compartilhado); falta escolher fornecedor e tamanho depois do teste de carga.
- Outras: enviar o e-mail à Evolution Foundation; conseguir o chip dedicado e um segundo número para o ensaio; criar a conta e as chaves de IA de nível pago só quando for testar; alterar variáveis na Vercel (F18, F15) e aplicar migrações no Supabase.

## 8. Regras de segurança e de trabalho (valem para qualquer ferramenta)
- NUNCA colar chaves, tokens, senhas, conteúdo de .env, QR codes, números de telefone nem dados de clientes em chats. Chaves vão direto para arquivo ou variável de ambiente, por terminal separado. Se uma chave aparecer em chat, revogar e gerar outra.
- Claude Code: não ler .env*, .vercel, supabase/.temp; não rodar vercel pull, vercel env pull, vercel link, supabase link, supabase db push, npm install sem autorização; não ligar plugins sozinho. Modo de aprovação PADRÃO (não automático); ler cada comando de Bash.
- SEMPRE proposta antes de implementar (até ~20 linhas, com arquivo:linha); só implementa depois do "aprovado".
- Uma tarefa por sessão; /clear ao trocar de tarefa; saída de testes só com código de saída, contagem e últimas 20 linhas.
- Fluxo de PR: branch tarefa/<nome>; verify em ambiente limpo (env -i PATH HOME + .env.test.example); commit sem atribuição nem coautoria; push da branch; PR em RASCUNHO; o dono lê a aba Files changed; marcar como pronto; esperar o CI inteiro (job pesado = Success, nunca Skipped); squash com mensagem limpa; apagar a branch. Nunca push direto na main. Nunca merge sem aprovação do dono.
- Migrações: Claude Code escreve e testa (PGlite e CI); o DONO aplica no banco ANTES de publicar o código; todo PR com migração traz o SQL de reversão.
- Testes: IA simulada nos testes automáticos; conversas com IA real só manuais e com dados fictícios. Toda tabela nova com client_id, RLS e teste "A não vê B".
- Fatos que mudam (preço, política da Meta, licença, planos gratuitos): confirmar na página oficial e marcar [T] ou "a confirmar" quando não der.

## 9. Como trabalhar só com Claude Code + ChatGPT (sem comprar créditos)
- Papéis: ChatGPT = planeja, escreve prompts para o Claude Code, revisa as respostas dele, redige textos (e-mails, termos de uso, descrições de PR). Claude Code = único que mexe no repositório (lê, propõe, implementa, testa).
- ChatGPT não vê o repositório: pedir que ele NUNCA invente arquivo, linha ou função. Qualquer afirmação sobre o código vira uma pergunta de verificação (grep) para o Claude Code. Pedir que marque o que é incerto.
- Economia no Claude Code: Sonnet 5.5 por padrão (modelo mais forte só para arquitetura e revisão de segurança); /clear entre tarefas; /compact se a sessão passar de ~100 mil tokens; ler por ID (grep -n "^\[.\] F10 " docs/FALTA.md); nunca ler PLANO_NAYA.md (~23 KB) nem NAYA_CONNECT.md (124 KB) inteiros; saídas curtas; /context para medir; /usage para ver o gasto.
- Cabeçalho padrão de qualquer prompt para o Claude Code (copiar):
  "Contexto: ~/Segundo Cérebro/Projetos/naya (welbertlucas/naya), branch main atualizada, Sonnet 5.5. Não leia nem mostre .env*, .vercel nem supabase/.temp. Nunca imprima valores de chaves. Texto simples, sem tabelas. Saída curta: nos testes, só código de saída, contagem e últimas 20 linhas. Não leia PLANO_NAYA.md nem NAYA_CONNECT.md inteiros. Tarefa: <ID e título; leia só a linha do ID em docs/FALTA.md>. PASSO 1, SOMENTE PROPOSTA (sem criar arquivos, sem branch), até 20 linhas, com arquivo:linha; pare e espere minha aprovação. PASSO 2, só depois da aprovação: branch tarefa/<nome>, implemente, rode o verify em ambiente limpo, commit na branch sem atribuição nem coautoria, push e PR em RASCUNHO; não marque como pronto."
- Ao colar respostas do Claude Code no ChatGPT: só o trecho relevante, sem segredos, sem telefones. Resposta cortada no terminal: pedir ao Claude Code para gravar em /tmp/<arquivo>.md e copiar com pbcopy < /tmp/<arquivo>.md.
- Aceitar mudanças só depois de ler a aba Files changed do PR no navegador.

## 10. Prompt de abertura para o ChatGPT (copiar e colar com este arquivo inteiro)
"Você é meu planejador técnico e revisor do projeto Naya.ia. Abaixo está o contexto completo (CONTEXTO_NAYA.md). Regras: (1) responda em português simples; eu não sou programador; (2) nunca invente arquivos, linhas, comandos ou fatos; quando não tiver certeza, diga 'NÃO CONFIRMADO' e proponha como verificar; (3) quem altera o código é o Claude Code, não você: seu trabalho é planejar, escrever prompts no formato da seção 9 (sempre proposta primeiro, depois implementação), revisar as respostas dele que eu colar e apontar riscos, contradições e o que faltou; (4) respeite as decisões da seção 3 e as regras da seção 8; se eu pedir algo que as contrarie, avise antes; (5) nunca peça nem aceite chaves, tokens, números de telefone ou dados de clientes; (6) preço, política da Meta, licença e planos gratuitos mudam: marque como 'confirmar na fonte oficial'; (7) priorize o menor custo e a menor mudança possível. Comece lendo o contexto e me diga: (a) em uma frase, onde estamos; (b) as 5 próximas ações, em ordem, separando o que eu faço do que o Claude Code faz."

## 11. Riscos e incertezas conhecidos
- Conexão não oficial: risco de banimento do número do cliente e violação dos termos do WhatsApp; a sessão do WhatsApp dá acesso a TODAS as conversas do número (custódia sensível); instabilidade quando o protocolo muda; ponto único de falha se vira o canal principal (F47).
- Evolution: versão 2.3.7 sem correções futuras e com Baileys candidata (rc); 2.4.x exige licença de terceiro com preço e disponibilidade desconhecidos; cláusula multiempresa a confirmar por escrito.
- Preview e Development provavelmente falam com o banco de produção e têm NAYA_SECRET (F18); /demo lê o banco no build (F11).
- Sem backup do banco e sem monitor externo (F06, F07). Supabase Free pausa por inatividade (uma semana); a documentação não dá número exato de requisições.
- Vercel Hobby veda uso comercial: o piloto com dado real e o site que anuncia o serviço podem infringir; decisão do dono adiada (F31).
- LGPD: mensagens de clínicas e estéticas podem conter dados de saúde (sensíveis); transferência internacional para provedores de IA e Azure; exclusão de dados do titular ainda não existe (F08).
- Titularidade do código do Motriz não confirmada (D01).
- Dados de demonstração podem mascarar defeitos reais (a IA nunca foi testada de ponta a ponta; o WhatsApp real nunca foi ligado).
- Fatos de terceiros (custos da Meta, preços de hospedagem, estado das versões da Evolution) vêm de fontes não oficiais ou de pesquisa de uma data: reconferir antes de decidir.
- 12/10/2026 (noite) F51/gateway: PR #87 (confirmação com opções 1/2/3) no ar. Teste real preparado para 13/10 09:00–09:05 (execução c764e286, agendamento 33cc8f06, empresa 0dd8437c); falta conferir TEST_MODE_DIRECT_CLIENT_IDS (valor ilegível pela API, tipo sensitive). Também no ar hoje: PR #89 (pedido de áudio reconhece "mande"/"em áudio"/etc.; só pt marcado = IA responde em português), PR #90 (pedido de e-mail em mensagem única, personalizável em Configurações → Conversas, bloqueante até e-mail válido, teto de 4 pedidos e depois equipe; migration 20261211000001 aplicada; cabeçalho da conversa recolhível; menu lateral mais fino) e PR #91 (foto de perfil do WhatsApp pelo gateway, confirmada funcionando). Gateway no Mac: containers naya-ensaio-* com reinício automático; Supabase local parado de propósito.
