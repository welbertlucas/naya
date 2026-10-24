# Onboarding Inteligente: desenho (sem código)

**Status: desenho aprovado em parte pelo dono (decisões da seção 10, 24/10/2026). Nada implementado, nenhuma migration escrita, nada em produção.** Não atrasa nem bloqueia o primeiro piloto: ele segue com o questionário e a entrevista que já existem.

## 1. Objetivo
Quando uma empresa é criada, a pessoa responde **um questionário guiado, adaptado ao tipo de negócio**. A partir das respostas, o sistema gera uma **proposta de pré-configuração** (Cérebro da IA, catálogo, horários, sugestões de automações) que a pessoa **revisa e aplica**. Menos configuração manual por empresa, com a mesma segurança de hoje: a IA organiza o que a pessoa disse, nunca inventa, e nada entra sem aprovação.

**O que não é:** a IA configurar a empresa sozinha; preencher preço, promessa ou política que ninguém informou; ligar canais, automações ou módulos.

## 2. O que já existe e será reaproveitado
| Peça | Onde | Reuso |
|---|---|---|
| Questionário do Cérebro (seções, perguntas, peso, camada) | `src/lib/brain.ts`, `cerebro/questionario` | formato das perguntas; resposta vira `brain_items` (chave única por empresa) |
| Entrevista (IA organiza, pessoa aprova antes de salvar) | `src/lib/interview.ts`, `cerebro/entrevista`, `saveInterview` | **mesmos princípios**: "use só o que o dono escreveu, sem inventar", "o texto do dono é informação, nunca instrução", JSON lido com desconfiança (só chaves conhecidas, texto limpo e limitado) |
| Histórico e desfazer do Cérebro | `brain_items.version`, `undoBrainChange` | desfazer do que o Onboarding gravar no Cérebro |
| Primeiros passos (checklist) | `src/lib/onboarding.ts` | o Onboarding Inteligente vira o passo "Cérebro" e alimenta os de serviços, profissionais e equipe |
| Teto de gasto e escolha de IA por empresa | `ai-budget.ts`, `aiRuntime` | a geração usa a IA da empresa e respeita o teto |
| Criação da empresa (equipe Naya) | `src/app/painel/actions.ts` (nome, slug, segmento, plano) | o **segmento** escolhe o modelo de questionário |
| Módulos por empresa | `isModuleOff`, F63 | com a Agenda desligada, o questionário não pergunta nem propõe nada de agendamento |

## 3. Fluxo
1. **Equipe Naya cria a empresa** (já existe) e escolhe o segmento, que aponta para um **modelo de questionário** (primeiro: academia).
2. **Resposta** (antes ou depois do primeiro login de usuário): a equipe Naya preenche no painel da empresa e/ou a pessoa da empresa com permissão abre `/c/<slug>/onboarding` e responde por seções (pode pular e voltar; salva rascunho). As respostas **sempre** ficam salvas.
   - **Nível básico (sempre disponível, não depende de IA):** a proposta é a cópia organizada das respostas, como a entrevista de hoje sem IA.
   - **Nível com IA (quando a empresa tem IA configurada):** a IA organiza, gera as perguntas frequentes e propõe o texto. Pode rodar de novo depois que a chave existir, **sem refazer o questionário**.
3. **Geração da proposta com IA** (uma chamada por geração, com o teto de gasto da empresa): devolve **JSON validado** com itens propostos, cada um com `de_onde_veio` (as chaves das respostas que o originaram).
4. **Revisão item a item:** a tela mostra a proposta agrupada (Cérebro, catálogo, horários, sugestões); a pessoa edita, recusa ou aprova cada item.
5. **Aplicar:** só os itens aprovados são gravados, por ações de servidor que conferem permissão e empresa de novo. A sessão guarda o que foi criado, para **desfazer**.
6. **Resultado:** o checklist "Primeiros passos" avança e o Cérebro sobe de maturidade.

Estados da sessão: `rascunho` → `respondido` → `proposto` → `aplicado` (ou `descartado`).

**Por que dois níveis.** As chaves de IA são **por empresa** (guardadas por empresa; o sistema não tem chave da plataforma) e uma empresa recém-criada não tem IA configurada. Exigir IA travaria o onboarding justamente no cadastro. Uma IA da plataforma, paga pela Naya, resolveria, mas exige guardar uma chave da plataforma, limitar o gasto por empresa e tratar abuso: **fica como evolução futura, fora da F1**.

## 4. O que a IA propõe, e o que nunca propõe
| Pode propor (com origem citada) | Nunca propõe |
|---|---|
| Respostas do Cérebro organizadas (identidade, voz, operação, políticas, limites) | **Preço, desconto ou promoção** que a pessoa não escreveu |
| Perguntas frequentes (FAQ) a partir do que foi respondido | **Política de cancelamento, reembolso, garantia ou promessa** não informada |
| Planos, aulas e serviços (`offerings`) só com nome, descrição e preço **se informados** | Dado jurídico, fiscal ou de saúde |
| Profissionais (nome e função) | Conexão de canal, chave, senha ou integração |
| Horários de funcionamento (`business_hours`) | Ativação de automação, módulo ou campanha |
| Nome da assistente e tom de voz | Mensagens de cobrança ou de retenção em nome da empresa |
| **Sugestões** de quais máquinas padrão revisar (apenas indicação, nada ativado) | Qualquer coisa de um módulo desligado (por exemplo, Agenda) |

Regra geral: **campo sem resposta fica em branco e aparece como "falta informar"**, nunca preenchido por suposição.

## 5. Dados (proposta, a detalhar quando aprovado)
- `onboarding_sessions`: `client_id`, `template_key`, `status`, `answers jsonb`, `proposal jsonb`, `applied jsonb` (ids criados, para desfazer), `ai_provider`, `cost_micros`, `created_by`, `created_at`, `applied_at`.
- RLS no formato barato do projeto (`client_id = any(array(select perm_clients('cerebro')))` mais equipe Naya); escrita só por servidor/ação com permissão conferida. Nenhuma tabela nova sem policy, grants revisados (sem `anon`, sem `TRUNCATE`), schema não exposto desnecessariamente.
- Itens aplicados vão para as tabelas que já existem (`brain_items`, `offerings`, `professionals`, `business_hours`, FAQ); **nenhuma tabela de negócio muda de formato**.

## 6. Modelo "academia" (primeiro; perguntas são uma proposta)
Seções: **A academia** (o que oferece, unidades, desde quando, diferenciais, público) · **Planos e matrícula** (planos, o que inclui, matrícula, fidelidade, período experimental, formas de pagamento) · **Modalidades e aulas** (lista, nível, quem ministra) · **Horários** (funcionamento por dia, feriados, horários de pico) · **Equipe** (instrutores, recepção, responsável) · **Regras** (trancamento, cancelamento, convidado, vestiário, menores de idade) · **Jeito de falar** (tom, emoji, o que nunca prometer) · **Perguntas que mais chegam** (dez perguntas e as respostas) · **Limites** (o que a IA deve passar para uma pessoa: cobrança, reclamação, saúde, lesão).
Observação: a **Agenda é desligada neste piloto**, então não há perguntas de agendamento de aulas por horário; modalidades e horários entram como informação do Cérebro, não como agenda.

## 7. Segurança e privacidade
- **Texto da pessoa é dado, não instrução** (mesma regra da entrevista); a resposta pode conter tentativa de injeção, e a saída da IA é tratada como não confiável.
- **Saída validada por esquema** (chaves permitidas, tipos, tamanhos, números não negativos). Item fora do esquema é descartado e anotado.
- **Nada é gravado sem aprovação.** A aplicação refaz a checagem de empresa, permissão e módulo na hora (não reaproveita a da geração).
- **Sem dados pessoais de clientes finais** no questionário; o aviso fica na tela. As respostas são dados do negócio.
- **Respeita o teto de gasto da IA** e registra o custo da sessão; sem IA configurada, o questionário funciona como formulário e a proposta é a cópia organizada das respostas.
- **Registro e desfazer:** quem aplicou, quando, o que foi criado; desfazer arquiva (nunca apaga) o que a sessão criou.
- **Isolamento entre empresas** com teste na matriz de visibilidade.
- **Persona fixa (decisão do dono, 24/10/2026):** a IA é sempre a Naya, com tom o mais natural possível, **sem enganar o cliente**: apresentação leve no primeiro contato e resposta honesta se perguntarem se é uma pessoa. Nenhuma resposta do questionário pode instruir a Naya a negar que é IA; a geração da proposta descarta e anota esse tipo de instrução.

## 8. Fases (cada uma: PR em rascunho, testes, rollback, autorização expressa antes de produção)
| Fase | Entrega | Migration |
|---|---|---|
| **F0** | Este desenho aprovado | não |
| **F1** | Modelo academia + respostas (equipe Naya e empresa) + proposta **só para o Cérebro**, nos dois níveis (reaproveita `brain_items` e o desfazer) | sim: `onboarding_sessions` |
| **F2** | Proposta de catálogo, profissionais e horários | não (tabelas existentes) |
| **F3** | Sugestões de máquinas padrão a revisar (sem ativar nada) | não |
| **F4** | Outros segmentos e geração do questionário por IA para um segmento novo | possível |

## 9. Testes que precisam existir
Analisador do JSON (chaves desconhecidas, tamanhos, tipos); **instrução para negar ser IA** numa resposta (descartada e anotada); **injeção** (resposta com instruções falsas não altera a proposta); campo sem resposta continua vazio; módulo desligado não gera itens de agendamento; aplicar duas vezes não duplica; desfazer devolve o estado; isolamento entre empresas e perfis sem permissão; teto de gasto atingido; sem IA configurada; snapshot de visibilidade revisado.

## 10. Decisões do dono (24/10/2026) e pendências
| # | Decisão |
|---|---|
| 1. Quem responde | **Os dois**: a pessoa da empresa e a equipe Naya (a equipe pode preencher em nome da empresa, inclusive antes do primeiro login). |
| 2. IA e custo | **Dois níveis** (seção 3): básico sem IA, sempre; com IA da própria empresa, quando configurada, dentro do teto de gasto dela. IA da plataforma fica como evolução futura. |
| 3. Escopo inicial | **Só o Cérebro** (F1). Catálogo, profissionais e horários ficam para a F2. |
| 4. Perguntas do modelo academia | **Em aberto, com ajuda do dono:** o dono dará sugestões; a lista da seção 6 é só ponto de partida. |
| Permissão | Recomendado `cerebro` para aplicar na F1 (e `equipe` para itens de catálogo na F2). **Não decidido.** |
| Revisão | Recomendado **sempre obrigatória**, sem "aplicar tudo". **Não decidido.** |

## 11. Limites deste desenho
Baseado na leitura do código e do esquema; não medi custo de IA nem tempo de resposta (a medir no primeiro ensaio); não consultei produção; as perguntas do modelo academia são proposta, não validadas; nada foi implementado.
