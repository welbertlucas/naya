# Naya.ia — Plano do atendente de IA omnicanal

> Versão revisada em 27/09/2026. Junta o plano original com os ajustes combinados na conversa.
> **Status: aguardando aprovação.** Nenhum código foi criado.

## Decisões já tomadas

| Tema | Decisão |
|---|---|
| Nome | **Naya.ia** (marca e identidade visual próprias, separadas do Motriz.ia) |
| Domínio | **naya.ia.br** (registrado em 03/10/2026 no Registro.br, válido até 03/10/2028; o app fica em `app.naya.ia.br` e o e-mail de envio sai pelo subdomínio `envio.naya.ia.br`). O `nayaia.ai`, cogitado no início, não é usado: não responde no DNS (conferido em 19/10/2026) |
| Pasta / repositório | `~/Segundo Cérebro/Projetos/naya` / GitHub `naya` (público) |
| Nomes no banco e no código | Em inglês, como no Motriz (`clients`, `contacts`, `conversations`...). Tela sempre em português |
| Reaproveitar o Motriz | Liberado (o Motriz é só do dono) |
| Resumo diário do dono | **E-mail às 8h** (Resend), já com "Com quem falar hoje" |
| Avisos urgentes (transferência, detrator) | E-mail + notificação no celular (painel instalável como app) |
| Cadastro inicial do Cérebro | Pelo painel, com a IA entrevistando o dono no chat |
| Número do piloto | Número novo (chip próprio para o bot) |
| Messenger | Depois do Instagram (exige página do Facebook) |
| Google Chat, ClickUp Chat e Discord | **Descartados** (28/09/2026): a equipe conversa no Chat da equipe da Naya; avisos por e-mail e notificação. Se algum cliente pedir, avisos num grupo por webhook (colar o link do grupo). |
| Vendas | Fora do sistema por enquanto (dados guardados, telas sem faturamento/ticket) |
| Visual | Layout ainda parte do Motriz, mas as **cores** mudaram (29/09/2026): visual neutro (branco/cinza), roxo só em botões e destaques, sem o tom esverdeado do Motriz. Logo de cérebro mantido. |

---

## 1. A tese do produto

Um atendente de IA que **vende, agenda e cobra retorno, e presta contas ao dono todo dia por e-mail**.

Público: academias e estúdios (pilates, funcional, crossfit e parecidos). Decisão do dono em 03/12/2026: a Naya é só para academias; clínicas, estéticas, salões, pousadas e escolas foram descartados. O site continua neutro, sem citar segmento.

Diferenciais:
1. **O dono não precisa abrir painel:** e-mail das 8h com conversas, agendamentos, vendas, quem espera resposta e qual anúncio trouxe mais contatos.
2. **Entende áudio:** transcreve e responde.
3. **Transferência humana elegante:** avisa o cliente, chama o atendente com um resumo e volta quando a conversa termina.
4. **Modo sugestão:** nas primeiras semanas a IA sugere e o dono aprova com 1 toque.
5. **Agenda própria da Naya**, fonte de verdade da disponibilidade operacional (sem integração com Google Agenda).
6. **Conectores opcionais** (EVO etc., Fase 3).
7. **Limites por segmento:** saúde e estética sem promessa de resultado nem diagnóstico.
8. **Um cérebro, todos os canais**, com caixa de entrada única e o mesmo cliente reconhecido em canais diferentes (por telefone ou e-mail; no Instagram só quando a pessoa informa).
9. ~~**Demo ao vivo na landing page** (chat do site com empresa fictícia).~~ REMOVIDO em 05/10/2026: o chat do site saiu do projeto.
10. **Comentário que vira conversa** no Instagram ("EU QUERO" → mensagem privada).
11. **Sinal por Pix** ao agendar (código do Motriz, sem intermediário).
12. **Prova de retorno:** o e-mail mensal mostra "gerou R$ X, N vezes a mensalidade".

---

## 2. Arquitetura

```
WhatsApp · Instagram · Site · Telegram · (Messenger depois)
      │  cada canal = um adaptador
      ▼
Adaptador: recebe → confirma na hora → ignora repetidas → FORMATO ÚNICO
      ▼
NÚCLEO (não sabe de que canal veio)
Next.js na Vercel (região São Paulo)  ◄──►  Supabase (São Paulo): banco, login, arquivos, pgvector, pg_cron
      ▼
Interface única de IA (AI SDK da Vercel): Claude · ChatGPT · Gemini
   ferramentas: ver serviços/preços, ver horários, agendar, remarcar, cancelar, transferir, registrar interesse
      ▼
Resposta volta pelo MESMO adaptador (formata botões, áudio, limites de texto, janela de 24h)
```

Regras de arquitetura:
- **Núcleo independente de canal.** Se um canal exigir mudança no núcleo, quem muda é a interface de adaptador.
- **Webhooks:** confirmar em poucos segundos, processar logo em seguida (`after()`) e ignorar mensagens repetidas pelo id externo.
- **Agendador:** pg_cron + pg_net do Supabase chamam o sistema a cada poucos minutos. O cron da Vercel grátis só roda 1×/dia.
- **IA multi-provedor pelo AI SDK:** escolha por empresa e por tarefa, plano B automático e registro de tokens/custo/tempo de cada chamada (`ai_usage`).
- **Proteção de custo:** limite de mensagens por contato por minuto, **teto de gasto diário por empresa** (ao atingir, responde só pelo FAQ e avisa o dono), histórico curto enviado à IA.
- **Métricas num lugar só:** conversas, agendamentos, comparecimento, vendas e retorno por anúncio calculados **somente em funções do banco**; painel, e-mail e MCP usam as mesmas funções (lição do Motriz).
- **Segredos** (tokens da Meta, Telegram, chaves de IA do cliente, Google): criptografados, numa tabela que só o servidor lê, nunca enviados ao navegador.

### Canais

| Canal | Fase | Custo | Observações |
|---|---|---|---|
| Telegram | 0 | Grátis | Valida o núcleo. Um bot por empresa; endereço identifica o canal + senha secreta do Telegram |
| ~~Chat do site~~ | — | — | REMOVIDO em 05/10/2026 (decisão do dono): o chat do site saiu do projeto. |
| WhatsApp | 0 (teste) / 1 (piloto) | Respostas dentro de 24h grátis; mensagens iniciadas pelo bot pagas pela Meta **na conta do cliente** | Assinatura conferida no texto original; número com/sem o 9 vira o mesmo contato; status nunca volta; fora da janela só com modelo aprovado |
| Instagram | fim da 1 | Grátis | Conexão direta pelo Instagram (sem página do Facebook); testadores até a aprovação da Meta (Fase 2); janela de 7 dias para humano; comentário → mensagem privada |
| Messenger | 2+ | Grátis | Exige página do Facebook |
| E-mail / SMS | 3 | Sob demanda | Só se algum cliente pedir |

Todos os canais da Meta chegam por **um endereço só**; o sistema identifica o canal pelo conteúdo.

### Custos

| Peça | Serviço | Agora | Quando começa a custar |
|---|---|---|---|
| Código | GitHub | Grátis | — |
| Site, painel, webhooks | Vercel Hobby | Grátis | 1º cliente pagante: Pro ~US$ 20/mês (Hobby não permite uso comercial) |
| Banco, login, agendador | Supabase Free | Grátis (máx. 2 projetos ativos por conta) | Clientes ativos: Pro ~US$ 25/mês (traz backups) |
| E-mail | Resend | Grátis até 3.000/mês | Acima disso |
| WhatsApp | Cloud API da Meta | Número de teste grátis (até 5 destinatários) | Na conta do cliente |
| IA | Claude Haiku / GPT mini / Gemini Flash | Poucos dólares de crédito; Gemini grátis **só com dados fictícios** | Centavos por conversa, embutido na mensalidade |
| Áudio | Transcrição do provedor mais barato | Centavos por minuto | Idem |
| Vetores | Um modelo de vetores fixo para todo o sistema | Centavos por base | — |
| Domínio | naya.ia.br (Registro.br) | Já registrado (03/10/2026, válido até 03/10/2028); o valor pago não está registrado aqui e não foi verificado | Renovação em 03/10/2028, pelo valor cobrado pelo Registro.br |
| Monitoramento | Verificador gratuito | Grátis | — |

Regra financeira: contas da Meta no nome do cliente; você cobra implantação + mensalidade. Custo fixo até ~10 clientes ≈ US$ 50/mês.

Nunca usar APIs não oficiais de WhatsApp (QR Code, Evolution, Z-API).

---

## 3. O Cérebro

Claude, ChatGPT e Gemini são o motor. O **Cérebro** é o conhecimento de cada empresa: pertence a ela e não depende de provedor.

| Camada | Como entra | Onde fica |
|---|---|---|
| Identidade, tom, operação, políticas, limites | Entrevista pela IA no painel + documentos | Itens do Cérebro |
| Catálogo, preços, promoções, horários livres | Cadastros do painel | **Banco, lido por ferramentas.** Nunca vira trecho de texto, para não responder preço antigo |
| Documentos e páginas | Upload (PDF) ou link | Trechos + vetores (pgvector) |
| FAQ aprovado | Manual ou sugerido das conversas | Itens + vetores |
| Memória do cliente | Extraída das conversas | Só preferências e histórico. **Nada de saúde.** Dono vê e apaga |

**Como responde:**
1. **FAQ direto (sem IA):** só com muita certeza, ou seja, a busca por significado **e** a busca por palavras concordam **e** as palavras que mudam o sentido batem ("Pix" ≠ "cartão"). No meio de um agendamento, prefere o nível 2.
2. **IA + trechos do Cérebro:** busca híbrida (significado + palavras) e a IA proibida de responder fora da base.
3. **Humano:** transfere com resumo.

A busca por palavras funciona mesmo se todos os provedores de IA caírem.

**Limites no código, não só no texto:** preço só do catálogo, IA sem ferramenta de desconto, agenda real, confirmação obrigatória antes de agendar. Instruções escondidas em mensagens, documentos ou páginas são tratadas como informação.

**Como aprende (sempre com aprovação do dono):** fila "ensine o Cérebro", sugestões de FAQ a partir das respostas humanas, **nota de maturidade calculada numa função do banco**, histórico de versões com desfazer (que refaz os vetores) e área de teste mostrando as fontes.

**Prova do Cérebro:** ~30 perguntas fixas por segmento (incluindo as que o bot não deve responder), rodadas com IA real ao trocar de modelo/provedor. Serve também para comparar Claude, ChatGPT e Gemini.

Leitura por link: só endereços públicos, com limite de tamanho e tempo. PDF escaneado → aviso ao dono (ler imagem fica para depois).

---

## 4. Modelo de dados (nomes em inglês, como no Motriz)

Toda tabela tem `client_id` (a empresa) e regra de acesso (RLS) por empresa, **com teste automático de isolamento**.

- `clients` (empresa): nome, segmento, fuso, plano, teto de gasto diário.
- `members`, `roles`, `invites`: quem acessa o painel e com qual perfil (dono, atendente, recepção). Portado do Motriz.
- `channels`: tipo, identificadores públicos, status, ativo.
- `secrets`: credenciais criptografadas de canais, IA e integrações. **Só o servidor lê.**
- `ai_settings`: provedor e modelo por tarefa (conversar, classificar, transcrever), ordem do plano B, uso de chave própria.
- `ai_usage`: provedor, modelo, tokens, custo, tempo, conversa.
- `integrations`: conectores externos (EVO etc.).
- `professionals`: quem atende, escala de trabalho, quais serviços faz.
- `offerings` (serviços): nome, duração, preço, preço promocional + validade, ativo.
- `brain_items`: camada, pergunta, resposta, aprovado, origem, versão.
- `brain_documents`: arquivo/link, status de leitura.
- `brain_chunks`: origem, texto, vetor (tamanho fixo), índice de busca por palavras.
- `brain_pending`: perguntas sem resposta e sugestões de FAQ.
- `brain_history`: quem mudou o quê, com desfazer.
- `contact_memory`: fatos úteis por contato (sem saúde), apagáveis.
- `contacts`: nome, telefone (padronizado), e-mail, origem, anúncio, etiquetas, opt-out, permissão de contato (data/canal).
- `contact_identities`: contato, canal, id externo. **Único por empresa + canal + id.**
- `ads`: id do anúncio e nome ("Promo Setembro").
- `conversations`: contato, canal, status (IA/humano/encerrada), atendente, resumo, janela expira em, janela humana expira em.
- `messages`: conversa, direção, tipo, conteúdo, transcrição, id externo (**único**, evita repetidas), status de entrega, custo.
- `appointments`: contato, serviço, profissional, início/fim, status, id no Google. **Trava contra sobreposição por profissional.**
- `sales`: contato, valor, data, serviço, conversa, agendamento, anúncio.
- `message_templates`: modelos aprovados pela Meta (categoria utilidade/marketing).
- `automations`, `automation_runs`: follow-ups; **cada envio registrado uma vez só**.
- `nps_responses`.
- `notification_targets`: e-mails do resumo e aparelhos para notificação urgente.

Funções de métricas no banco (fonte única): resumo do dia, funil, retorno por anúncio, maturidade do Cérebro, resumo mensal de retorno.

---

## 5. Reaproveitar do Motriz (`~/motriz`)

Portar adaptando (é uma cópia: correções futuras precisam ser feitas nos dois):
- Multi-empresa, RLS, login, usuários, perfis e convites.
- Cérebro (questionário, documentos, FAQ, montagem do contexto). A busca por significado é nova, porque o Motriz não usa pgvector.
- Lógica das Máquinas de follow-up (quem, quando, qual mensagem). O envio real pelo WhatsApp é novo.
- Agendamento online (horários livres por profissional, antecedência, duração).
- Pix copia e cola (testado contra o exemplo do Banco Central).
- NPS + pedido de avaliação no Google.
- Criptografia de segredos.
- Componentes do painel (conversas, cards de números).
- Estrutura de testes (Vitest, GitHub Actions) e regras do CLAUDE.md.

Não vem: Financeiro, RH, DRE, Conteúdo, relatórios em slides, site do Motriz, marca Motriz.ia, arquivos de chaves, dados e histórico do repositório.

Ideia para o futuro: o item P0.2 do Motriz (WhatsApp + caixa de entrada) pode usar o Naya como parte de atendimento, em vez de construir tudo duas vezes.

---

## 6. Fases e etapas

Cada etapa termina com lint + testes, lista de arquivos e **parada para aprovação**.

### Fase 0 — Fundação (grátis, ~1–2 semanas)
- **Etapa 0 — CLAUDE.md e repositório:** pasta, GitHub (público), CLAUDE.md com as regras deste plano.
- **Etapa 1 — Contas (uma por vez, esperando confirmação):**
  - Eu faço: repositório no GitHub, ligação com a Vercel (região São Paulo), chave de criptografia.
  - Você faz:
    - projeto no Supabase (São Paulo; conferir limite de 2 grátis).
  - Testes de banco **sem Docker**: PGlite (Postgres dentro da ferramenta de testes) no computador + Supabase completo no GitHub Actions a cada envio.
  - Primeiro publicar uma versão mínima; depois:
    - bot no @BotFather;
    - app da Meta com WhatsApp, número de teste e **token permanente** (usuário do sistema);
    - chave de IA com limite de gasto.
  - Chaves só pelo comando `!`, nunca no chat.
- **Etapa 2A — Lista do que portar do Motriz** → aprovação.
- **Etapa 2B — Tabelas + testes de isolamento** de cada uma (PGlite local + Supabase completo no GitHub Actions).
- **Etapa 3 — Núcleo + Telegram:**
  - formato único e interface de adaptador;
  - contato, conversa e mensagem, com confirmação rápida e sem repetidas;
  - IA com ferramentas (`list_offerings`, `handoff`, `register_interest`);
  - proteção de custo; registro em `ai_usage`; "digitando..."; limite de 4.096 caracteres;
  - testes com IA simulada (repetidas, teto de gasto, isolamento).
- **Etapa 3B — ~~Chat do site~~ + WhatsApp de teste** (itens da tabela de canais) ~~+ página de demonstração com empresa fictícia~~. (Chat do site e /demo removidos em 05/10/2026.)
- **Etapa 4 — Cérebro, parte 1:** entrevista, camadas, maturidade, área de teste.

### Fase 1 — MVP e piloto (grátis/centavos, ~3–4 semanas)
Piloto num estúdio próprio, com **número novo**.
- **Etapa 5 — Cérebro, partes 2 e 3:**
  - documentos, busca híbrida, 3 níveis e prova do Cérebro;
  - fila "ensine", sugestões, versões e memória do cliente.
- **Etapa 6 — Agenda:**
  - ✅ **6A (2026-09-29): agendar pela conversa.** O cliente diz solto ("quero limpeza de pele sábado de manhã"), a Naya acha o serviço, o dia e o período citados (`src/lib/booking-chat-rules.ts`), mostra os horários livres de verdade (reaproveita `daySlots`) e só marca depois de uma confirmação explícita ("sim"). Sem entender nem o serviço nem o dia (ou com o agendamento online desligado), cai no link de sempre. A trava contra horário duplo já existe no banco (exclusão por profissional + horário); se alguém ocupar o horário entre a lista e a confirmação, a Naya avisa e mostra o que sobrou.
  - ✅ **6A, completar o pedido (2026-09-30):** quando só o serviço OU só o dia vem na mensagem (nunca cai mais no link nesse caso), a Naya pergunta o que faltou ("Qual serviço você quer marcar?" ou "Para qual dia?"), guardando o que já entendeu (inclusive período e profissional citados) até a pessoa responder (`src/lib/booking-chat.ts`, passo `"faltando"`).
  - ✅ **6A, agenda interna (2026-09-29): grid de horários livres** na tela de marcar horário (`src/components/slot-picker.tsx`), reaproveitando `daySlots`, em vez de só digitar a hora ou usar "Quem está livre?" com data/hora manual.
  - ✅ **6B (2026-09-30): remarcar e cancelar pela conversa.** Detecta o pedido direto (sem precisar que a política de cancelamento esteja escrita no Cérebro), mostra qual agendamento quando há mais de um, e sempre confirma antes de mexer de verdade (`src/lib/reschedule-chat.ts`). Cancelar só pede confirmação; remarcar reaproveita a mesma busca de horários livres do agendamento novo. Desligado quando o agendamento online da empresa está desligado, como o 6A.
  - ~~sinal por Pix~~ — descartado a pedido do dono (2026-09-30).
  - ✅ **6C (2026-09-30): agendamento online só confirma depois da aprovação da equipe.** Pela conversa (WhatsApp, Telegram, site) ou pela página pública, o pedido já reserva o horário na hora (ninguém mais marca em cima, mesma trava do banco), mas fica com status "pendente" até a equipe aprovar ou recusar na Agenda — que mostra um aviso no topo com quem pediu, o serviço e o horário, com os botões Aprovar/Recusar ali mesmo. Aprovado, some do aviso e segue como um agendamento normal; recusado, é cancelado com o motivo "Não aprovado pela equipe". Configurável por empresa em Configurações → Atendimento → "Agendamento online" (ligado por padrão); desligando, a Naya volta a confirmar sozinha na hora. Também entrou no alerta geral do painel.
  - ~~agenda própria + Google Agenda compartilhado~~ — descartado a pedido do dono (2026-09-30): a Agenda da Naya é a agenda operacional do estabelecimento, não a agenda pessoal de cada profissional; um compromisso pessoal no Google Agenda de um profissional não deve bloquear a disponibilidade dele enquanto estiver escalado para trabalhar. Sem Google OAuth, sem consulta de Free/Busy, sem sincronização com o Google Calendar.
  - **aviso ao profissional por e-mail** quando marca, remarca ou cancela — precisa de infraestrutura de e-mail (Resend), que ainda não existe no Naya; faz sentido montar junto da Etapa 8 (resumo diário por e-mail), que já precisa da mesma base, em vez de uma conta avulsa agora;
  - ✅ **"horário concorrido" na página pública (2026-09-29):** dias e horários marcados com 🔥 quando o histórico real de agendamentos (últimos 120 dias, função `public.booking_demand`) mostra que costumam lotar — sem número inventado, e só aparece com amostra suficiente (pelo menos 15 agendamentos no período; senão fica em silêncio). Continua junto com as reservas de verdade (`booking_holds`) que já apareciam (🔒 e "N pessoas estão escolhendo agora").
- **Etapa 7 — Humano e automações:**
  - painel de conversas: assumir/devolver, a IA para na hora, "Ana está respondendo", aviso ao cliente se ninguém assumir;
  - avisos urgentes por e-mail + notificação no celular;
  - automações (1º/3º/7º dia, confirmação 24h com botões, lembrete 2h, falta):
    - sem envio duplicado;
    - param quando o cliente responde;
    - horário silencioso 21h–8h no fuso da empresa (lembrete cedo vai na noite anterior);
    - opt-out por palavra ("parar", "sair");
    - canal certo para cada cliente;
    - modelos da Meta fora da janela.
- **Etapa 8 — Resumo diário por e-mail** (com "Com quem falar hoje") e **transcrição de áudio**.
- **Etapa 9 — Painel mínimo:** caixa de entrada única com ícone e filtro por canal, leads, agendados, comparecimentos, vendas.
- **Etapa 10 — Instagram** (testadores) + comentário → mensagem privada.
- Política de privacidade simples publicada (exigida pela Meta).
- Backup diário gratuito pelo GitHub e verificador de bot fora do ar.

### Fase 2 — Primeiros clientes pagantes
- CNPJ (conversar com contador; MEI pode não cobrir software) e verificação do negócio na Meta.
- Aprovação do app da Meta (Instagram para clientes reais).
- Implantação manual por cliente.
- Atribuição por anúncio, NPS, modo sugestão, limites por segmento.
- Vercel Pro e Supabase Pro com a receita do cliente.
- Termos de uso (dono responde pelo conteúdo do Cérebro), política de privacidade completa, acordo de tratamento de dados (LGPD).
- Messenger.
- **Criador de artes integrado (editor + modelos com variáveis + IA).** Análise e decisões em
  `docs/ROADMAP_CRIADOR_DE_ARTES.md` (2026-10-02). Primeiro passo: prova de conceito (Konva + exportação + PPTX no
  Canva). Integração com a conta do Canva (API + OAuth) fica para depois da primeira versão.

### Fase 3 — Escala
- Tech Provider da Meta: cliente conecta o próprio número e mantém o app do WhatsApp Business no celular (coexistência).
- Multiunidades, conectores (EVO, agendas de clínica), MCP para o dono.
- E-mail/SMS sob demanda; avisos em grupo (Google Chat/Slack/Discord) por webhook, se pedirem.
- Unificação avançada de contatos.

---

## 7. Preço (validar no piloto)

- **Planos com nome** em vez de faixa. Exemplo:
  - **Essencial:** WhatsApp + site, Cérebro, FAQ.
  - **Completo:** todos os canais, agenda, follow-ups, resumo diário.
- **Mensalidade:** R$ 197–397, com IA incluída até uma **franquia de conversas**:
  - conversa = um cliente atendido em 24h;
  - acima da franquia: pacote extra, ou o bot responde só pelo FAQ até o mês virar.
- **Implantação:** R$ 500–1.500. Testar também "grátis com 12 meses de contrato" ou diluída nas mensalidades.
- **Custos da Meta:** na conta do cliente (cartão cadastrado na Meta faz parte da implantação).
- **Chave de IA própria:** desconto opcional.
- **Medir no piloto:** custo de IA por conversa, % resolvido sem humano, agendamentos e vendas gerados, tempo economizado.
- **Revisar o preço 1×/ano** (custos em dólar).

---

## 8. Checklist de riscos

- [ ] WhatsApp tem duas vias: oficial (Meta) e não oficial via gateway/QR. A não oficial é opção do cliente e via do piloto (F44, responsável pela implementação), com riscos próprios e aceite registrado, e nunca substitui a oficial onde esta é exigida (modelos aprovados, janela de 24h, envio em massa). Nenhum outro provedor não oficial sem decisão do dono.
- [ ] LGPD: uma linha de aviso com link na primeira mensagem, opt-out respeitado, dados isolados por empresa, memória sem saúde, exclusão a pedido.
- [ ] Política da Meta (2026): IA restrita ao negócio, nunca assistente genérico.
- [ ] Limite de gasto no provedor **e** teto por empresa + limite por contato.
- [ ] Backup: cópia diária gratuita antes de clientes reais; backups do Supabase Pro depois.
- [ ] Verificador de bot fora do ar com aviso por e-mail.
- [ ] Nota de qualidade do número na Meta (opt-out, cuidado com marketing).
- [ ] IA sem promessas indevidas: limites no código + prova do Cérebro.
- [ ] Saúde e estética: sem promessa de resultado nem diagnóstico.
- [ ] Termos: o dono aprova o Cérebro e responde pelas informações do negócio.
- [ ] Isolamento entre empresas testado automaticamente a cada mudança.
- [ ] Vercel Pro no primeiro cliente pagante.
- [ ] Conflito de interesse: se um dia oferecer à World Gym, declarar formalmente e não participar da decisão.
