# Revisão estrutural e de UX da Naya (2026-10-03)

Princípio: **complexidade para o sistema, simplicidade para o usuário.** Fácil de começar, poderosa quando necessário
(progressive disclosure: o essencial primeiro; o avançado só quando faz sentido).

## 1. Arquitetura atual (o que existe hoje)

Menu principal (12 itens, quase todos de um nível só): Dashboard · Conversas (+ Chat da equipe, desde hoje) · Radar (CRM) · Agenda ·
Contatos · Marketing Digital (abas: Campanhas, Indicações, Artes, Textos, E-mail Marketing) · Satisfação (NPS) (Visão geral, Pesquisas,
Respostas) · Cérebro da IA · Relatórios · Naya via MCP · Máquinas · Configurações (9 abas).

Dados relevantes: `contacts` (tags `text[]` livres, temperatura, etapa do funil), `appointments` + `professionals` + `offerings`
(sem salas, unidades, bloqueios nem recorrência), `surveys`/`survey_questions`/`survey_invites`/`survey_responses`/`survey_answers`
(pesquisas, 6 tipos de pergunta, convite individual por token), `brain_items`/`brain_pending`/`brain_history` (Cérebro com aprovação),
`automations` (Máquinas: sistema, por evento e e-mail marketing), `email_templates` (assunto + texto + botão em layout fixo).

## 2. Problemas encontrados

| # | Problema | Efeito |
|---|---|---|
| 1 | O CRM está partido em dois menus: **Radar (CRM)** (recomendações, funil, fila, modelos de mensagem) e **Contatos** (lista). | Quem procura "cliente" não sabe onde ir. "Modelos de mensagem" mora no Radar sem ter relação com ele. |
| 2 | **Etiquetas não têm lugar**: são texto livre em `contacts.tags`, criadas "de passagem" na conversa ou no cadastro, sem tela para ver, renomear, juntar ou apagar. | Duplicatas (`vip`, `VIP `, `vip-gold`), sem visão do que cada uma agrupa. |
| 3 | **E-mail** estava espalhado em 3 lugares (Configurações, Máquinas, Marketing Digital). | Resolvido hoje: remetente e templates em Marketing Digital → E-mail Marketing; as máquinas seguem em Máquinas. |
| 4 | **Naya via MCP** é integração técnica no menu principal, no mesmo nível de Agenda e Contatos. | Ocupa um lugar nobre para um uso raro. Deve ir para Configurações → Integrações. |
| 5 | **Pesquisas** (opinião) e a necessidade de **Questionários** (coleta estruturada) usam a mesma estrutura mas têm propósitos diferentes. O Cérebro também tem um "questionário" próprio (entrevista do negócio). | Risco de nome repetido e de misturar respostas de opinião com dados cadastrais/saúde. |
| 6 | **Configurações** tem 9 abas planas (Empresa, Serviços, Atendimento, Conversas, Resumo, Canais, Kit, IA, Usuários). | Longa para escanear; mistura "o que a empresa é" com "como o sistema funciona". |
| 7 | **Agenda**: a tela tem muitos controles sempre visíveis (profissional, serviço, filtros), mesmo para empresa com 1 profissional. | Recepção lenta; iniciante vê opções que não usa. |
| 8 | **Editor de e-mail** é um formulário (assunto, texto, botão) com layout fixo. | E-mail "simples"; sem imagem, colunas ou blocos. |
| 9 | **Aprendizado do Cérebro**: já existe "Ensine a Naya" (sugestões vindas da IA e da equipe, aprovação do dono), mas não conta **frequência**, não agrupa perguntas parecidas e não mostra a **fonte**. | O dono não sabe o que vale aprovar primeiro. |

## 3. Arquitetura proposta

### 3.1 Menu (alvo; revisado na Etapa 2 com as correções do dono)
1. **Dashboard**
2. **Conversas** (WhatsApp, Instagram, site, Telegram, Chat da equipe)
3. **Radar** (módulo principal de relacionamento/CRM operacional): Visão geral · **Contatos** · **Etiquetas** · Funil · Fila de mensagens · Modelos de mensagem.
   O Radar **não** é absorvido por Contatos: Contatos e Etiquetas é que são seções dele. Pode crescer com atenção, leads sem retorno, inativos, pendências e indicadores.
4. **Agenda**
5. **Marketing Digital**: Campanhas · Artes · Textos · Indicações · E-mail Marketing
6. **Satisfação (NPS)** e, nas próximas etapas, **Questionários** ao lado dele
7. **Cérebro da IA** · 8. **Relatórios**
9. **Naya via MCP** — fica no menu principal, com uma linha de descrição (diferencial da Naya); não vai para Configurações
10. **Máquinas**
11. **Configurações** em grupos: **Empresa** (Empresa, Serviços e profissionais, Atendimento e agenda, Kit da marca) · **Atendimento e IA** (Conversas, Canais, Inteligência artificial, Resumo diário) · **Acesso** (Usuários e permissões)

Regra: um item de primeiro nível só se for área de trabalho diária ou diferencial; o resto vai em Configurações.

### 3.2 Contatos e Etiquetas (feito nesta etapa)
- Etiquetas continuam sendo `contacts.tags` (as mesmas do Radar, das Campanhas, das conversas e dos filtros das Máquinas): **nenhuma
  tabela nova, nenhuma quebra**. Nova tela **Contatos → Etiquetas**: lista com contagem, filtro (clique abre Contatos já filtrado),
  renomear (renomear para um nome existente **junta** as duas) e apagar de todos os contatos. Tudo com permissão `clientes` e
  funções de banco que conferem a empresa (testadas: uma empresa não toca nas etiquetas da outra).
- Contatos ganha o filtro `?etiqueta=` (soma com busca e "cadastro incompleto"; a seleção em massa respeita o filtro).
- Próximo (Etapa 3): etiqueta como **condição de Máquina** em qualquer gatilho (hoje só no e-mail marketing) e cor opcional.

### 3.3 Questionários (novo módulo — **precisa da sua aprovação**, ver §5)
Não reaproveitar `surveys` (opinião, anônima ou não, sem versão): estrutura própria, mas **reaproveita a infraestrutura** (tipos de pergunta, página
pública por token, convite por contato, mesmo desenho de RLS).

- `questionnaires` (empresa, nome, descrição, ativo, **obrigatório**, **periodicidade em dias**, texto de aceite editável)
- `questionnaire_versions` (questionário, **número da versão**, perguntas congeladas em JSON, texto do aceite congelado, publicada em).
  Editar um questionário publicado cria a **versão seguinte**; respostas antigas continuam ligadas à versão em que foram dadas.
- `questionnaire_assignments` (contato, questionário, versão exigida, estado `pendente | enviado | respondido | vencido`, link por token,
  vencimento) — é isto que vira **pendência no contato** (🔴/🟢) e que a recepção acompanha.
- `questionnaire_responses` + `questionnaire_answers` (versão respondida, contato, respostas) e **`questionnaire_acceptances`**
  (contato, resposta, versão do questionário, **versão do texto aceito** e o texto, data/hora, IP, user agent). É **registro de aceite/consentimento**,
  não assinatura qualificada: a tabela guarda também `signature_provider` e `signature_ref` (nulos hoje) para uma integração futura de assinatura eletrônica.
- Dados sensíveis (saúde): acesso restrito por permissão nova `questionarios`, resposta nunca vai para a IA nem para o Cérebro, e entra nas regras de LGPD
  (finalidade, retenção, exclusão a pedido).

### 3.4 Pendências e Máquinas
Pendência = `questionnaire_assignments` aberta. Na ficha do contato: lista com semáforo. Nas Máquinas: **gatilho "pendência criada / vencida"** e passo
"enviar link do questionário" (reaproveita o motor atual, que já tem lembrete por passo); a pendência fecha sozinha quando a resposta chega.
Fluxo: contato criado → questionário obrigatório → pendência → link → lembrete → conclusão.

### 3.5 Agenda (revisão — Etapa 4)
Já suporta profissionais, serviços, durações e **nunca dois atendimentos no mesmo horário do mesmo profissional** (constraint de banco).
Faltam bloqueios, salas/recursos, unidades e recorrência (nada disso existe hoje em tabela). Proposta: (a) **fluxo curto** Cliente → Serviço →
(Profissional só se houver mais de um) → Horário livre → Confirmar; (b) campos de sala/recurso/unidade **só aparecem se a empresa cadastrar**;
(c) opções avançadas atrás de "Mais opções"; (d) novas tabelas `resources`, `blocks`, `locations` só quando a primeira empresa precisar.

### 3.6 E-mail Marketing (Etapa 5)
Editor por **blocos** (título, texto, imagem, botão, divisor, espaço, colunas, logo, rodapé), salvo como JSON e renderizado para e-mail (tabelas + estilos em linha;
fontes seguras), com **templates da Naya** (somente leitura, duplicáveis) e **próprios**; HTML personalizado só em modo avançado, **sempre sanitizado**.
Variáveis `{{nome}} {{primeiro_nome}} {{empresa}} {{servico}} {{data}} {{hora}} {{cidade}} {{assistente}}` (hoje o sistema usa `{nome}` com chaves simples: manter as
duas sintaxes funcionando). Os templates atuais continuam valendo (viram um bloco de texto + botão).

### 3.7 Aprendizado contínuo do Cérebro (Etapa 6)
Já existe o laço **Detectar → Sugerir → Aprovar** (`learnFromAi`, `learnFromStaff`, tabela `brain_pending`). Evolução proposta, sem treinar modelo:
1. **Agrupar** perguntas parecidas e contar **frequência** ("Vocês trabalham com Gympass? — 7 vezes");
2. mostrar **fonte** (conversas, correção da equipe, documento, questionário);
3. fila de revisão **ordenada por frequência**: Aprovar / Editar / Rejeitar; aprovado vira `brain_items` (entra no Cérebro);
4. **o Cérebro já é consultado antes da IA** (camadas Cérebro → IA → menu): resposta aprovada e confiável não gasta token;
5. regra de ouro mantida: **nada crítico muda sozinho** (preço, promoção, horário, política vêm de ferramentas/banco, não de texto aprendido).
Ciclo: Operação → Aprendizado → Conhecimento → Automação → Resultado → Novo aprendizado, com histórico (`brain_history`) para o dono controlar e desfazer.

## 4. Etapas e custo

| Etapa | Conteúdo | Banco | Tamanho |
|---|---|---|---|
| **1 (feita agora)** | Etiquetas (tela + filtro + menu Contatos em grupo) + este documento | 1 migration (3 funções) | pequena |
| 2 | Menu final: Radar→Contatos, MCP→Configurações→Integrações, Configurações em grupos | nenhum | pequena (só navegação; rotas antigas continuam) |
| 3 | **Questionários**: versões, link público, convite, respostas, aceite, histórico, permissão própria | 6 tabelas + RLS + testes de isolamento | **grande** |
| 4 | Pendências na ficha do contato + gatilho/passo nas Máquinas | pequena | média |
| 5 | Agenda: fluxo curto e progressive disclosure | nenhum no começo | média |
| 6 | E-mail por blocos + templates da Naya | colunas em `email_templates` | **grande** |
| 7 | Aprendizado do Cérebro: frequência, agrupamento, fonte, fila priorizada | colunas em `brain_pending` | média |

Ordem sugerida: 2 → 3 → 4 → 7 → 5 → 6 (Questionários e aprendizado dão mais valor por esforço; o editor de e-mail é o mais caro).

## 5. Decisões que dependem de você
1. **Aprovar o desenho de Questionários** (§3.3), em especial: permissão própria `questionarios`, respostas fora do alcance da IA e prazo de retenção.
2. **Texto de aceite**: a Naya oferece um texto padrão editável; vale revisão de um advogado antes de usar com dado de saúde (LGPD, art. 11).
3. ~~Menu final~~ — decidido: Radar é módulo principal com Contatos dentro; MCP continua no menu principal.
4. **Variáveis de e-mail** `{{nome}}`: manter também `{nome}` (recomendado) ou migrar tudo.
