# Decisões do projeto Naya.ia

> Este arquivo reúne as decisões do dono (D0 a D19), as remoções de escopo e as decisões de 05/10/2026. Conforme o `docs/CONTEXTO.md`, as decisões prevalecem sobre qualquer texto antigo.
> Toda decisão nova entra aqui, com data.
> **Origem:** o texto foi recuperado do histórico das conversas (F26), sem reescrever o sentido; as fontes estão listadas abaixo. Onde há "Atualização", a decisão foi alterada depois pelo dono; o texto original continua logo acima, para consulta.

## Fontes consultadas

- **Conversa de 04/10/2026, 19:48 (mensagem do dono):** a lista "DECISÕES APROVADAS" 1 a 18 e a correção de negócio que virou a D0. É a base das decisões D1 a D18 (a numeração D# é a da posição na lista).
- **Conversa de 04/10/2026, 20:11 (mensagem do dono):** reescreve a D0 e a D16, cria a regra "free-first" e ajusta as D6, D8, D17 e D18.
- **Conversa de 04/10/2026, 20:20 (mensagem do dono):** cria a D19 e define as ressalvas e os limites do Azure.
- **`docs/CONTEXTO.md`, seção 3 ("Decisões tomadas"):** as decisões de 05/10/2026 e o resumo das anteriores. Arquivo local, não versionado.
- **`CLAUDE.md` e `docs/FALTA.md`:** estado atual de cada decisão (indicado em "Situação").
- Observação sobre a numeração: o antigo `docs/decisoes.md` de `~/Projetos/naya` (17 itens, de 04/10) usa outra numeração e foi substituído pela lista acima. A "D10" que a D5 manda corrigir é a Agenda daquele arquivo antigo (Google Agenda como espelho).

---

## D0 — Quem paga o quê (04/10/2026)

Prevalece sobre qualquer outra decisão.

**Origem (mensagem das 19:48):** os clientes conectam as PRÓPRIAS contas e credenciais de IA (Claude, OpenAI, Gemini etc.) e pagam diretamente aos provedores. A Naya NÃO assume o custo de IA dos clientes e NÃO paga os provedores para repassar depois. Credenciais por empresa, cifradas e isoladas. O consumo continua registrado por empresa, como estimativa para acompanhamento. A Naya fornece infraestrutura, orquestração e interface.

**Texto completo (mensagem das 20:11):**

- **IA da empresa** (conversa, assistente, relatórios, textos, classificação, transcrição com a chave da empresa): credenciais próprias da empresa, cifradas e isoladas por `client_id`. A EMPRESA paga direto ao provedor. A Naya não paga nem repassa.
- **Embeddings do Cérebro:** chave paga da plataforma (projeto Google Cloud com faturamento ativo). A NAYA paga. Exceção assumida.
- **Voz e tradução (Azure):** chave da plataforma. A NAYA paga (ou usa a cota gratuita). Exceção assumida. O Azure continua ATIVO em produção e NÃO deve ser desligado nem substituído por Gemini ou outro provedor sem uma decisão futura específica do dono.
- **Dono de cada custo:** todo custo precisa ter um dono explícito no código e nos dados: campo `cost_owner` ('company' | 'platform'). O consumo mostrado ao cliente é só o de `cost_owner = 'company'` (rótulo "estimativa"). Os custos 'platform' são internos, para acompanhar custo e margem da Naya.

Relacionada: a D9 (cobrança pelo software, sem IA incluída).

**Situação:** o campo `cost_owner` foi implementado (F22, PRs #110 e #111). O texto do `CLAUDE.md` que diz "ainda não existe" está desatualizado em relação a isso.

## D1 — Caminho do projeto (04/10/2026)
Evoluir o repositório existente (`~/naya`, `welbertlucas/naya`). Não criar repositório novo. `~/Projetos/naya` vira só a fonte dos docs, skills, hook e `settings.json`.

## D2 — Documentação (04/10/2026)
Reescrever `docs/decisoes.md` em cima do `PLANO_BOT.md` do repositório (02/10). Os docs fatiados do plano antigo (`visao-produto.md` etc.) NÃO vão para o repositório. O `CLAUDE.md` existente recebe só um acréscimo, sem substituir nada. Não mexer no `AGENTS.md`.
**Situação:** `PLANO_BOT.md` foi renomeado para `PLANO_NAYA.md` (commit e4461ac).

## D3 — Banco em inglês (04/10/2026)
Manter (`client_id` etc.). O glossário mapeia empresa = `client`. Telas em português.

## D4 — App secret da Meta (04/10/2026)
Manter o único da plataforma. Reavaliar na Fase 2 (Tech Provider vs. app por cliente).

## D5 — Agenda (04/10/2026)
Google Agenda descartado. Agenda própria, com trava de horário duplo no Postgres. (Corrige a antiga D10 do documento anterior.)

## D6 — Nenhum dado real em nível gratuito (04/10/2026)
**Original:** nenhum dado real de cliente em provedor de nível gratuito. Em produção, bloquear no código.
**Atualização (20:11):** nenhum dado real em nível gratuito de provedor de IA que use o conteúdo para melhorar produtos; confirmação de faturamento ativo nas chaves Gemini das empresas, com a responsabilidade declarada no guia como do cliente. Para o Azure, ver "Azure F0" abaixo (a D6 não se aplica enquanto os termos tratarem F0 e pago igualmente).
**Situação:** bloqueio no código previsto (F-D6, pelo `VERCEL_ENV`), conforme `docs/CONTEXTO.md`.

## D7 — Credenciais de IA por empresa (04/10/2026)
Como já é: manter `secrets`, a tela de IA e o `ai-connect-guide`. O guia deve orientar chave dedicada à Naya e limite de gasto configurado no próprio provedor.

## D8 — Teto diário de IA (04/10/2026)
**Original:** continua sendo da empresa (proteção do dinheiro dela). Alertas em 80% e 100% também por e-mail ao dono, não só no painel.
**Atualização (20:11):** o teto diário de IA é da empresa; o aviso no painel continua e os alertas de 80% e 100% por e-mail ficam para depois do piloto.
**Situação (F04, feito):** a empresa altera o teto (máximo US$ 1.000/dia); padrão US$ 2 (200 centavos); valor 0 = IA DESLIGADA (nunca "sem limite"); sem configuração = padrão; falha na leitura do gasto = a IA não responde.

## D9 — Cobrança (04/10/2026)
A Naya cobra implantação e mensalidade pelo software, sem IA incluída. Cobrança automática só depois de haver clientes pagantes.

## D10 — Congelamento até o piloto (04/10/2026)
Congelar funcionalidades novas até o piloto (artes, e-mail marketing, integração EVO/`NAYA_CONNECT`). Marco: piloto no estúdio de personal do dono, só com o que falta: fila de reprocessamento, logs de erro, auditoria do superadmin, Turnstile e domínios do widget.
**Situação:** o `CONTEXTO.md` registra que o envio avulso de e-mail marketing para UM contato dependia de o dono reabrir a D10. O `FALTA.md` dá a F24 como concluída em 05/10/2026; não encontrei nas fontes o registro formal dessa reabertura.

## D11 — Migrações (04/10/2026)
Continuar o contador do repositório (criada à mão). Nunca usar `supabase migration new` sem renomear. O contador atual está descrito no `CLAUDE.md`.

## D12 — Deploy (04/10/2026)
Trabalhar em branches, com prévia da Vercel, e merge na `main` só com CI verde.
**Situação:** a produção só recebe um commit da `main` depois dos testes (F27, job de deploy no GitHub Actions).

## D13 — Avisos ao dono (04/10/2026)
Avisos ao dono por e-mail (Resend, já usado). Telegram só para os alertas técnicos do dono.
**Atualização:** o Telegram foi encerrado em 08/10/2026 (`CLAUDE.md`): o histórico fica só para consulta, sem envio nem nova conexão. Avisos por e-mail e notificação.

## D14 — Motriz (04/10/2026)
Segue em aberto até o dono confirmar a titularidade do código do Motriz. Reaproveitar do Motriz só adaptando; nunca copiar chaves, dados ou histórico. Checar também que nada no repositório veio de dados, credenciais, documentação ou arquivos da World Gym ou do EVO (mensagem das 20:20).

## D15 — Modelos homologados (04/10/2026)
Lista de modelos homologados, definida pela Naya e testada contra os guardrails. O plano B só troca entre modelos homologados.
**Situação (F29, em andamento):** a PR #115 trouxe o executor da homologação e a lista (vazia de propósito); falta a rodada real (parte 2).

## D16 — Exceções em que a Naya paga (04/10/2026)
**Original:** embeddings (`GOOGLE_EMBEDDING_KEY`) com chave paga da plataforma, registrada como exceção, com dados reais só nela, confirmando nos termos do provedor que o nível pago não treina com os dados. Voz e tradução (Azure): o dono pediu uma proposta.
**Texto reescrito (20:11), que substitui "Azure desligado em produção":**
1. **Embeddings:** manter `gemini-embedding-001` (1536 dimensões), chave paga da plataforma, chave de produção separada da de desenvolvimento, cota diária limitada na API do Google (alerta de orçamento não corta), custo registrado com `cost_owner = 'platform'`. Registrar que o conteúdo do Cérebro de todas as empresas passa por esta conta (termos de uso e acordo de tratamento de dados).
2. **Azure voz e tradução:** ativo em produção. Registrar o custo em dinheiro em tabela ou coluna separada do `ai_usage` (`cost_owner = 'platform'`), por empresa e por mês, para custo e margem. Ordem de transcrição de áudio: manter como está (Azure antes do Gemini da empresa).
3. **Decisão do dono:** manter o Azure ATIVO em produção e priorizar ferramentas gratuitas enquanto não houver cliente pagante.
4. **Limites do Azure (20:20):** 25% da cota por empresa e alertas em 70% e 90%, como ponto de partida. Ao bater o limite, avisar também a empresa. Enquanto não existir o bot técnico do Telegram, os alertas ao operador vão por e-mail.
5. **Nunca perder a mensagem:** quando a cota ou um limite se esgota, a mensagem do cliente vai para fila ou para a equipe.

## D17 — Consumo como "estimativa" (04/10/2026)
Rotular o consumo mostrado ao cliente como "estimativa" (a fatura do provedor é a referência), e corrigir o custo 0 dos embeddings e a falta de valor em voz e tradução. **Atualização (20:11):** o rótulo vale só para custos da empresa (`cost_owner = 'company'`).

## D18 — MCP (04/10/2026)
O dono usa a própria assinatura de Claude ou ChatGPT (inclusive plano gratuito) para consultar a Naya; a Naya não paga a inferência. Em produção: OAuth por usuário, empresa derivada da credencial (nunca parâmetro), ferramentas somente leitura por padrão e escrita só com confirmação, limite de requisições e registro de uso por empresa, sem contar no teto diário de IA. A URL com token embutido fica só para uso interno e testes. Registrar nos termos de uso que os dados consultados saem para o provedor escolhido pelo dono.
**Atualização (20:11):** MCP desligado para dados reais no piloto.
**Situação:** o MCP só vale para empresa de demonstração (`demo = true`) até existir OAuth (F23, F42); o token em URL continua sem expiração nem limite de taxa.

## D19 — "Free-first" até o primeiro cliente pagante (04/10/2026, 20:20)

**Regra geral (20:11):** prioridade para ferramentas gratuitas até o primeiro cliente pagante. "Gratuito" só é aceito quando (1) apenas limita a quantidade e (2) os termos oficiais permitem uso comercial com dado real e não usam o conteúdo para melhorar produtos. Qualquer gratuito que falhe em (1) ou (2) precisa de decisão do dono antes de receber dado real.

**Decisão (20:20):** o dono NÃO vai assinar planos pagos de Vercel, Supabase, Resend nem GitHub por enquanto. Desenvolvimento e testes só com dados fictícios. Gatilhos para pagar:
- **Vercel Pro:** antes do piloto com dados reais de clientes ou no 1º cliente pagante (ou antes, se a Vercel avisar).
- **Supabase Pro:** no 1º cliente pagante.
- **Resend:** ao atingir cerca de 70 e-mails/dia por uma semana.
- **GitHub:** se o CI esgotar os minutos mesmo depois da otimização.
- **Azure:** passar ao nível pago no 2º cliente, ou com 70% da cota por dois meses seguidos.

**Riscos registrados:** o Vercel Hobby restringe o uso a "non-commercial personal use only" (termo oficial citado na análise de 04/10) e o site `naya.ia.br` anuncia o serviço. Não assumir que o dono tem plano pago em nada.

**Situação:** o item de Vercel Pro está em aberto no `FALTA.md` (F31).

### Azure F0 — ressalvas aceitas (20:20)
O Azure F0 foi aceito, com as ressalvas: (a) região do recurso Azure e se há transferência internacional; (b) gatilho para o nível pago (acima); (c) confirmar nos termos oficiais se o F0 tem garantia de disponibilidade.
Pela documentação oficial citada na análise de 04/10, o tratamento dos dados é igual no F0 e no nível pago.

---

## Remoções de escopo

- **Removidos do produto:** o aviso ao profissional por e-mail (marca, remarca, cancela) e a atribuição por anúncio. Os restos na interface foram removidos do código em 14/10/2026 (F25); a tabela `ads`, `contacts.ad_id` e a função `ads_return` seguem no banco, sem uso.
- Instagram e Messenger: só se o piloto pedir (P2), conforme o `CONTEXTO.md`; o estado atual está no `FALTA.md`. Discord fora do roadmap (exige processo sempre ligado). Google Agenda descartado: a agenda própria é a fonte da verdade.

## Decisões de 05/10/2026 (WhatsApp) — conforme `docs/CONTEXTO.md`

- **Modelos aprovados da Meta** (templates) para mensagens fora da janela de 24h: NÃO submeter agora; pendência por decisão do dono (F05). Fora da janela, o código só adia ou falha.
- **Custo da Meta:** desde 01/10/2026, respostas livres e modelos de utilidade dentro da janela passam a ser cobrados por mensagem, com franquia mensal por número (valores a confirmar na página oficial). A conta do WhatsApp é do CLIENTE.
- **Conexão NÃO oficial** (QR code, via gateway) = opção do cliente e via do piloto (F44). Reverte a regra antiga "nenhuma API não oficial". O dono conhece os riscos (banimento do número, violação dos termos do WhatsApp, instabilidade, sem suporte).
- **Ativação** pelo próprio cliente, na tela, sem aprovação da equipe. Aceite obrigatório e registrado (quem, quando, versão do texto). A equipe mantém botão de desligar para emergências. Em saúde e estética: aviso reforçado e confirmação digitada ("ENTENDI"). Chip dedicado, nunca o número principal de um negócio (mudado em 03/12/2026, ver abaixo).
- **Gateway:** Evolution API é a primeira candidata (não uma certeza). A Naya hospeda um gateway multi-instância (uma instância por empresa), servidor pequeno pago e compartilhado a partir do 1º cliente externo; custo fixo embutido na mensalidade (custo da plataforma, exceção da D0). "Traga seu gateway" é opção avançada futura.
- **Desenho com driver intercambiável:** a Evolution fica atrás de uma interface da Naya; nada do formato dela vaza para o núcleo nem para o banco; histórico de conversas só no banco da Naya; testes de contrato.
- **Licença da Evolution API:** Apache 2.0 com condições adicionais (manter logo e direito autoral dos componentes de frontend; exibir aviso claro, dentro do sistema, de que a Evolution é usada). Pendências de licença em `FALTA.md` (F48).
- Nunca instalar pacotes "anti-ban" nem de origem duvidosa.

## Decisões de 29/10/2026 (agenda e Instagram)

- **Sem agenda por enquanto, em nenhum canal.** A Naya não oferece, não marca, não confirma nem sugere horários; quem combina é a equipe. Feito pelo interruptor da plataforma (`src/lib/modules.ts`, `PLATFORM_OFF = ["agenda"]`), que bloqueia o módulo "agenda" para toda empresa por cima do que está no banco: telas, link público, máquinas de agenda, resumo diário, MCP, conselhos do relatório e chat (menu sem "Agendar um horário", preços sem convite, pedido de horário passa para a equipe, IA instruída). Nada foi apagado: para religar, basta tirar a chave da lista.
- **Instagram leva para o WhatsApp.** No Instagram a Naya tira dúvidas; quando o cliente pede a equipe (ou horário), em vez de pedir telefone e passar a conversa, manda o link do WhatsApp do negócio (canal oficial: número gravado no nome do canal; gateway: número perguntado ao gateway na hora). Sem WhatsApp conectado, o Instagram segue como antes. Regras em `src/lib/instagram-whatsapp.ts`.
- Fora desta decisão: o site (www.naya.ia.br) ainda fala em agendar; os dados de agendamentos existentes ficam intactos.

## Em aberto

- **Motriz:** titularidade do código (D14).
- **Tech Provider vs. app da Meta por cliente:** Fase 2 (D4).
- **Cobrança automática:** meio de pagamento e faturas depois do 1º cliente pagante (D9).
- **D10:** confirmar por escrito se o dono reabriu a D10 para o envio avulso de e-mail marketing (F24, já concluída em 05/10/2026).
- **Custo da plataforma escondido do dono da empresa:** `speech_usage`, `translation_usage` e `ai_usage` hoje são legíveis pela empresa; decisão adiada (registrada em 16/10/2026, fora da lista original do dono).

## Decisões de 03/12/2026 (WhatsApp do piloto)

- **Número principal pelo QR Code é permitido.** O piloto vai atender pelo número que a academia já usa, conectado pelo QR Code (via não oficial, F44). Muda a regra de 05/10/2026 ("chip dedicado, nunca o número principal de um negócio"). Chip dedicado continua sendo o recomendado.
- **Riscos conhecidos pelo dono:** se o WhatsApp banir o número, a academia perde o canal principal com os alunos, não só a Naya; a recepção usa o mesmo número. Enquanto o gateway roda no Mac (hospedagem da Fatia 1), a Naya para de responder quando ele está desligado ou sem internet; o celular da academia continua recebendo tudo.
- **Condições:** aceite por escrito do responsável pela academia, que é quem corre o risco; começar com volume baixo; nenhum envio em massa (Máquinas e Marketing ficam desligados no piloto); cópia dos contatos e das conversas antes de conectar. Quando a equipe responde pelo celular, a Naya pausa a conversa por 120 minutos (já existe).

## Decisões de 06/12/2026 (envio em massa pelo WhatsApp por QR)

- **Trava no QR em vez de via oficial.** Campanhas e mensagens do Radar (fila `crm_tasks`, `mensagem_ia`) que saem por um número de WhatsApp por QR (`whatsapp_gateway`) têm limite de **150 por dia em cada número** (dia no fuso da empresa) e ritmo de **até 5 a cada 5 minutos** por número. O que passa do limite volta para a fila e sai no dia seguinte, sem falhar. A conta fica no banco (`reserve_bulk_send`, `bulk_send_slots`). Migration `20261214000030_f60_trava_qr.sql`.
- **Só a equipe Naya muda o limite** de cada número (tabela `channel_bulk_limits`, Painel Naya › empresa › WhatsApp por QR); a empresa vê, não aumenta. Zero pausa o envio em massa do número.
- **Fora da trava:** respostas de atendimento, lembretes, confirmações, Máquinas e pesquisas. O número oficial da Meta e o Instagram seguem sem essa trava.
- **Não muda as condições do piloto de 03/12/2026:** lá, Máquinas e Marketing ficam desligados no número principal da academia. A trava protege o número quando o envio em massa for usado; não libera envio em massa no piloto.
- Alternativa avaliada e não escolhida agora: campanha pelo número oficial com modelo de marketing aprovado (R$ 0,3217 por mensagem entregue, pago pela empresa, F45).

## Decisões de 06/12/2026 (ritmo das respostas no WhatsApp por QR)

- Para não arriscar o número numa inauguração com muitas mensagens, as respostas da Naya pelo WhatsApp por QR (`whatsapp_gateway`) seguem um ritmo: **juntar mensagens seguidas por 6 segundos**, **atraso variável de 3 a 8 segundos** (contado do início do preparo, então não soma ao tempo da IA) e **teto de 20 respostas por minuto em cada número**. Passou do teto, a resposta espera até 15 segundos pela vez e depois sai do mesmo jeito: nenhuma resposta se perde.
- Vale por padrão em todo número QR. O número oficial da Meta e o Instagram não mudam.
- Efeito conhecido: a primeira resposta passa a levar uns 10 a 20 segundos.
- O "digitando" continua opcional por número (Configurações › Canais); ligado, aparece durante a espera.

## Decisões de 06/12/2026 (preço, desconto e "grátis" na resposta da IA, F62)
- A resposta livre da IA só pode citar valor em dinheiro, desconto em % ou "grátis" que esteja no que ela recebeu (catálogo de serviços, Cérebro e respostas anteriores da Naya). A conferência é no código, antes de enviar.
- Valor fora disso: a resposta não sai. O cliente recebe "Vou confirmar esse valor com a equipe e já te respondo por aqui. 😊", a conversa passa para a equipe com os valores encontrados no resumo, e a resposta não vira aprendizado.
- "Grátis" / "sem custo" também é barrado quando o catálogo e o Cérebro não falam em grátis (decisão do dono).
- Porcentagem só conta quando a resposta fala em desconto ou promoção ("100% focado em você" passa).
- Valor que só o cliente disse (memória do contato) não conta como fonte. No Cérebro, preço sem "R$" perto de palavra de preço ("Mensal: 150", "150/mês") ou com centavos conta.
- Limites conhecidos: na resposta, valor por extenso, valor sem moeda e porcentagem sem palavra de desconto passam sem conferência; frases negativas ("não é grátis") também são seguradas; a mensagem segura é só em português.

## Decisões de 06/12/2026 (aviso de cliente esperando a equipe, F56)
- Não há e-mail urgente. Enquanto houver cliente esperando a equipe, o painel toca um alerta a cada 1 minuto, marca a aba com "(!)" e mostra uma faixa com o link da conversa.
- Ouvem todos com acesso a Conversas, mesmo quem desligou o som de mensagem nova.
- O alerta para quando alguém da equipe responde na conversa ou a devolve para a Naya.
- Limites: só toca com o painel aberto e depois do primeiro clique ou tecla na página (regra dos navegadores).

## Decisões de 06/12/2026 (usuários só por cadastro)
- Quem tem a permissão "equipe" cadastra o usuário com nome, e-mail e perfil. Não existe mais link de convite aberto, que qualquer pessoa com o link usava para entrar.
- A senha continua sendo criada pela própria pessoa, pelo link do e-mail. Quem cadastra nunca vê nem define a senha de ninguém.
- Quando o e-mail automático não sai (limite do envio grátis), a Naya cria um link reserva para mandar pelo WhatsApp. Esse link vale só para o e-mail cadastrado, uma vez, por 7 dias.
- Os links abertos que já existiam foram desativados.
