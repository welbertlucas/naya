# Desenho do Pacote B: dados vivos que a Naya consulta (horários, modalidades, grade de aulas, planos e multas)

**Status: decisões D1 a D9 aceitas pelo dono em 26/10/2026, com as recomendações da seção 9 (registro na seção 9).** Nada implementado ainda, nenhuma migration escrita, nada em produção. Este documento desenha; a implementação começa pela fatia 1. Cada fatia da seção 8 vira um PR próprio, em rascunho, com plano de aplicação no molde de `docs/PLANO_APLICACAO_ONBOARDING_SESSOES.md`.

## 1. O que o dono pediu (resumo fiel, após a fumaça do onboarding)
1. **Aulas coletivas:** o dono ou o gerente atualiza a cada mudança (a aula muda de horário ou de dia) e a Naya responde com base nessa atualização. Preenchimento intuitivo; ler o PDF da grade foi levantado como alternativa.
2. **Planos e preços:** atualização constante; a Naya responde com base neles, inclusive **fidelidade, multa de cancelamento, estacionamento, formas de pagamento** e afins. Preenchimento mais flexível.
3. **Cancelamento:** campo para o **nome do plano e o valor da multa**, porque o critério da multa muda e a Naya precisa ler o valor atual.
4. **Modalidades:** em vez de digitar nome e descrição de cada uma, um **banco com as 32 modalidades** mais comuns no Brasil; ao escolher, a Naya sugere "o que é, para que serve e benefícios", **editável antes de salvar**.
5. **Horário de funcionamento:** um **quadro** em vez de digitar, rápido, com **replicar horários**; a Naya responde com base nele.

Fora deste pacote (já entregue no Pacote A, PR #210): perguntas por página, total, voltar e editar, revisão em lote, Fazer depois, exemplos de tom. Fica para fase posterior: levar o dono direto ao onboarding no login.

## 2. O que existe hoje (lido no código e no banco em 26/10/2026)
| Assunto | Hoje | Consequência para o desenho |
|---|---|---|
| Horário de funcionamento | Tabela `business_hours` (uma linha por dia da semana: abre, fecha, janela de agendamento) e `business_exceptions` (feriados e horário especial). **Já tem tela** em Configurações > Atendimento. | O quadro é uma tela melhor para a mesma tabela. **Mas a resposta da Naya sobre horário vem hoje só do texto livre do Cérebro** (`horarios`); a tabela alimenta as automações (lembrete, confirmação, NPS), não a resposta. |
| Uma faixa por dia | Chave `(client_id, weekday)`: **um intervalo por dia**. | Academia que abre das 6h às 12h e das 16h às 22h não cabe. Decisão D1. |
| Catálogo | `offerings` (nome, tipo, preço, promoção, ativo). O tipo já aceita `aula` e `plano`. A regra D1 do onboarding ("o catálogo prevalece sobre preço em texto") **já está implementada** no onboarding para preços. | Planos podem morar no catálogo, com uma tabela de condições ao lado (seção 4.3). |
| Como a Naya responde | Dois caminhos: (a) **sem IA**, por regras e palavras em `reply.ts`, a partir de `Knowledge` (assuntos do Cérebro, FAQ aprovada, catálogo); (b) **com IA**, a partir de trechos (`knowledgeChunks`). Montados em `reply-data.ts` e `brain-data.ts`. | Dado novo precisa entrar **nos dois caminhos**, senão a empresa sem IA não o enxerga. |
| Documento no Cérebro | `brain_documents` já extrai o texto de PDF e DOCX (`unpdf`, `mammoth`, **sem IA, no servidor**) e a Naya usa o texto como trecho. | Anexar o PDF da grade **já é possível hoje**, mas como texto solto (não editável por aula, fica velho quando a grade muda). Seção 4.2. |
| Permissões | Permissões `catalogo` (serviços e profissionais), `cerebro`, `configuracoes`; RLS barata com `is_staff()` e `perm_clients(...)`. | Reutilizar o padrão. Sem tabela nova fora dele. |

## 3. Princípios
1. **Dado estruturado é a fonte da verdade; o texto livre complementa.** Quando o mesmo assunto existe nos dois, vale o estruturado (regra T5, seção 6).
2. **A Naya nunca inventa.** Campo vazio vira "vou confirmar com a equipe", nunca "não tem". Para multa, **"sem multa" é uma escolha explícita**, diferente de "não informado".
3. **Quem atualiza é gente da empresa com permissão**, rápido, sem passar pelo onboarding. Toda mudança guarda quem e quando, e as de preço e multa guardam o valor anterior.
4. **Custo adicional R$ 0.** Descrições de modalidade vêm de um banco fixo no sistema, não de IA a cada clique. Nenhum dado novo vai a provedor de IA além do que a Naya já usa para responder.
5. **Informação, não reserva.** A grade informa dias e horários; não reserva vaga nem promete lotação. Combina com a Agenda desligada no piloto.
6. **Falha segura.** Sem a tabela (migration não aplicada) ou com erro de leitura, a Naya volta a responder como hoje, pelo texto livre.

## 4. As peças

### 4.1 Quadro de horários de funcionamento
- **Tela:** grade de 7 linhas (domingo a sábado) com "aberto", abre e fecha. Ações rápidas: **copiar uma linha para os outros dias**, "mesmo horário de segunda a sexta", "marcar fechado". Datas especiais (feriado) pela tabela `business_exceptions` já existente, com uma lista simples.
- **Dados:** a própria `business_hours` (sem tabela nova) enquanto for uma faixa por dia (D1).
- **A Naya:** passa a montar o texto de horário **a partir do quadro** ("Segunda a sexta, 6h às 22h; sábado, 8h às 14h; domingo, fechado"), e não só do texto livre. Pergunta tipo "abre no feriado?" usa as datas especiais.
- **Cuidado:** a tabela também define as janelas de envio das automações. Editar o quadro muda quando a Naya envia lembrete e NPS. É o comportamento desejado, mas a tela deve avisar.

### 4.2 Grade de aulas coletivas
- **Dados (tabela nova `class_sessions`):** empresa, modalidade (ligada ao banco de modalidades, ou nome livre), dia da semana, início, fim, instrutor (opcional, texto), sala (opcional), nível ou público (opcional), observação, ativa. Mais `atualizada em` e `por quem` por linha.
- **Tela:** quadro semanal (colunas = dias, linhas = horários) ou lista por modalidade; **adicionar, duplicar para outro dia, mover** e **desativar** com poucos cliques. Botão **"Confirmar que a grade está atualizada hoje"** grava a data de confirmação da grade inteira. Se a confirmação passa de um prazo (D5), a tela mostra um aviso ao dono e ao gerente.
- **Mudanças temporárias** (aula cancelada hoje, feriado, substituto) ficam para uma segunda versão (`class_exceptions`, no molde de `business_exceptions`), para não inchar a primeira.
- **A Naya:** responde "Que dias e horas tem pilates?", "Tem aula de muay thai à noite?" a partir da tabela, citando **a data da última confirmação** quando for antiga ("segundo a grade confirmada em 20/10"). Não afirma vaga nem reserva.
- **PDF da grade (decisão D2):** três graus, do menor ao maior risco.
  - **P0 (recomendado agora):** só o quadro manual.
  - **P1 (já existe):** anexar o PDF como documento do Cérebro. Zero custo e sem IA, mas é texto solto e envelhece; por isso, pela regra T5, **o quadro prevalece** e o PDF é só complemento.
  - **P2 (precisa da sua exceção à decisão D2 do onboarding "sem leitura de documentos"):** importar as aulas do PDF para **linhas editáveis do quadro**. Só por ação do dono ou gerente, o resultado **nunca é salvo sozinho**: abre como rascunho para conferir linha a linha. Se usar IA para estruturar, o conteúdo do PDF sai para o provedor e custa centavos, então entra a autorização por uso e o aviso de privacidade (O5). Sem IA (leitura de tabela por regras) funciona só para PDFs bem formatados.

### 4.3 Planos, preços, fidelidade e multa
- **Preço no catálogo:** cada plano é uma linha de `offerings` com `kind = 'plano'`, **não reservável**, com preço e promoção. Isso reaproveita a regra "o catálogo prevalece" e o alerta de valor fora do catálogo que o onboarding já tem.
- **Condições (tabela nova `plan_terms`, uma linha por plano):**
  - **Periodicidade:** mensal, trimestral, semestral, anual ou avulso.
  - **Matrícula ou taxa de adesão:** valor, ou nenhum.
  - **Fidelidade:** `nenhuma` ou número de meses.
  - **Multa de cancelamento:** tipo (`sem_multa`, `valor`, `regra`, `nao_informado`), **valor em reais** e **regra em texto** (o critério, que muda).
  - **Formas de pagamento:** lista (Pix, cartão recorrente, boleto, etc.) e dia de vencimento, opcionais.
  - **Estacionamento:** texto curto.
  - **O que inclui:** texto.
  - **Extras flexíveis:** pares "rótulo e valor" livres (armário, toalha, convidado), que dão o preenchimento flexível pedido.
  - **Confirmação:** quem confirmou e quando.
- **Multa (pedido do dono):** na tela, por plano, **nome do plano (já é o da linha), tipo e valor da multa**, mais a regra. A Naya só cita um valor de multa quando o tipo é `valor` e o campo está preenchido; para `nao_informado` diz que vai confirmar com a equipe; para `sem_multa` pode afirmar.
- **Onde fica a edição:** na tela de catálogo que já existe (serviços), com o formulário de condições do plano. Mudança de preço e de multa guarda o valor anterior (`catalog_changes`, seção 5).
- **Alternativa descartada:** colocar tudo numa tabela só de planos e duplicar o preço. Duplica a verdade do preço e quebra a regra do catálogo.

### 4.4 Modalidades
- **Banco fixo no código** (`src/lib/modalities.ts`): as 32 modalidades que o dono listou, cada uma com **o que é, para que serve e benefícios**, escritas por nós em linguagem neutra, **sem promessa de resultado** (sem "emagrece", "cura", "garantido"). O dono revisa o texto do banco antes de entrar.
- **Tela:** seletor com as 32 mais "outra modalidade". Ao marcar uma, o campo de descrição abre **já preenchido e editável**; só salva ao confirmar. Modalidade que a academia não oferece simplesmente não é marcada.
- **Dados (tabela nova `company_modalities`):** empresa, chave do banco (ou nula para "outra"), nome, descrição, nível ou público (opcional), ativa. Existe para ligar a grade de aulas à modalidade e para a Naya descrever cada uma.
- **Por que tabela própria e não o catálogo:** modalidade não tem preço; no catálogo ela apareceria como "preço sob consulta", o que engana.
- **Sem IA a cada clique** (R$ 0). Se um dia o dono quiser texto sob medida, a IA da própria empresa pode propor, sempre editável (fase futura).

## 5. Dados, permissões e segurança
- **Permissões:** grade, modalidades, planos e multas com `catalogo`; horários com `configuracoes` (como hoje). Dono e gerente com a permissão editam; atendente não, salvo o dono conceder (D4).
- **RLS no padrão do projeto:** leitura por `is_staff()` ou `perm_clients(...)`; escrita só pelo servidor (ou pela permissão certa, conforme cada tabela já faz). Tabelas novas nascem sem privilégio para `anon` e sem `TRUNCATE`, como nas migrations de endurecimento de 23/10.
- **Histórico:** `catalog_changes` (empresa, tabela, linha, antes, depois, quem, quando) para preço, multa, fidelidade e grade. Responde "quem mudou a multa e quando" sem depender de log de aplicação.
- **Dados pessoais:** nenhum dado de aluno entra. Nome de instrutor é opcional e é dado de equipe; a tela orienta a usar só o que pode ser divulgado.
- **Módulos:** independentes da Agenda; não exigem módulo novo.
- **Migrations:** só em produção com plano, pré e pós-validação somente leitura, rollback testado e autorização expressa do dono, como fizemos com `onboarding_sessions`. O código vai primeiro e tolera a ausência da tabela.

## 6. Como a Naya passa a ler (e a regra de precedência T5)
1. **`Knowledge`** (caminho sem IA) ganha: `hoursText`, `classes`, `plans` (com condições) e `modalities`. `reply.ts` ganha assuntos novos reconhecidos por palavras: **aulas** ("que dia tem pilates", "grade"), **multa e fidelidade** (junto de `cancelamento`), **estacionamento** e **planos** ("mensalidade", "quanto custa o plano anual").
2. **`knowledgeChunks`** (caminho com IA) ganha trechos curtos e datados: "Grade de aulas (confirmada em dd/mm)", "Planos e condições", "Horário de funcionamento", "Modalidades".
3. **Precedência T5:** para o mesmo assunto, **estruturado > texto livre do Cérebro > documento**. O texto livre continua entrando como complemento (ex.: tom e exceções), mas **não pode contradizer** número do estruturado: se um trecho livre traz valor diferente do plano, a Naya usa o do plano. Isso muda o comportamento da Naya em produção; por isso é a parte de maior cuidado e tem testes de regressão próprios (seção 7).
4. **Dados velhos:** grade sem confirmação recente, ou preço sem confirmação, faz a Naya acrescentar "confirme na recepção". O prazo é a decisão D5.
5. **Custo:** os trechos novos são pequenos (dezenas de linhas por empresa); sem impacto relevante em tokens.

## 7. Testes e verificação
- **Unidade:** formatação do horário, da grade e dos planos; a regra "campo vazio nunca vira 'não tem'"; multa por tipo; precedência T5 (trecho livre contradizendo o plano perde).
- **Integração (PGlite e Supabase local):** RLS de cada tabela nova (quem lê, quem escreve, anon sem acesso); rollback; ausência da tabela não derruba a resposta.
- **Regressão da Naya:** conjunto fixo de perguntas ("abre domingo?", "qual a multa do plano anual?", "tem pilates à noite?") antes e depois, com e sem IA; nenhuma resposta existente muda sem a tabela nova preenchida.
- **Navegador:** como no Pacote A, com Supabase local e dono de teste, incluindo copiar horário, mover aula e preencher multa.
- **Produção:** observação nos 30 minutos seguintes a cada migration, como no onboarding.

## 8. Entrega em fatias (cada uma: PR em rascunho, testes, plano de aplicação, rollback)
Ordem recomendada (mudou em relação à primeira proposta porque a grade depende das modalidades):
| # | Fatia | Migration | Muda a resposta da Naya? | Risco |
|---|---|---|---|---|
| 1 | **Quadro de horários** (tela nova sobre `business_hours`, Naya responde pelo quadro) | Não (D1: uma faixa por dia) | **Sim**: horário passa a vir do quadro | Baixo a médio (automações usam a mesma tabela) |
| 2 | **Modalidades** (banco das 32, seletor, descrição editável) | Sim (`company_modalities`) | Sim, acrescenta | Baixo |
| 3 | **Grade de aulas** (quadro semanal, confirmação, aviso de velha) | Sim (`class_sessions`, `catalog_changes`) | Sim, acrescenta | Médio |
| 4 | **Planos, multa e condições** (+ regra T5 completa) | Sim (`plan_terms`) | **Sim: muda precedência** | Médio a alto |
| 5 | Mudanças temporárias de aula; importação de PDF (se aprovada) | Sim (`class_exceptions`) | Sim | Médio |
O onboarding passa a **apontar** para essas telas: as perguntas M01 (modalidades), M02 (grade), P01 e R01 (planos e multa) e H01 (horário) viram "preencher agora" e contam como respondidas quando o dado estruturado existe, para não repetir o que o dono já preencheu.

## 9. Decisões do dono (com recomendação)
**Registro: em 26/10/2026 o dono mandou seguir todas as recomendações abaixo (D1 a D9).** A implementação segue a ordem da seção 8, uma fatia por PR, e a regra T5 (D8) e a multa (D6) só chegam à produção na fatia 4, com autorização expressa.
| # | Decisão | Recomendação |
|---|---|---|
| D1 | **Horário com duas faixas no mesmo dia** (ex.: 6h às 12h e 16h às 22h)? Exige mudar a chave da tabela e as automações. | **Fatia 1 só com uma faixa por dia**, mais um campo de observação ("fecha para almoço 12h às 14h"). Duas faixas numa fatia própria, depois, se o piloto precisar. |
| D2 | **PDF da grade:** só quadro manual (P0), anexar como documento (P1, já existe) ou importar para linhas editáveis (P2, exceção à decisão D2 do onboarding)? | **P0 agora**, P1 como complemento. P2 só depois de a grade manual estar em uso, com sua exceção expressa e revisão linha a linha. |
| D3 | **Descrições das 32 modalidades:** banco fixo escrito por nós (R$ 0) ou IA a cada clique? | **Banco fixo**, com você revisando os textos antes. |
| D4 | **Quem edita** horários, grade, planos e multa: dono e gerente com permissão; atendente só se você autorizar? | Dono e gerente; atendente e recepção só leem. |
| D5 | **Prazo para a grade ser considerada velha** e fazer a Naya avisar "confirme na recepção" (por exemplo, 30 dias)? | 30 dias, ajustável por empresa. |
| D6 | **Multa:** campos tipo + valor + regra em texto, e a Naya só cita valor quando o tipo é "valor"? | Sim, como na seção 4.3. |
| D7 | **Planos no catálogo (`offerings`, kind plano) com tabela de condições ao lado**, em vez de tabela própria só de planos? | Sim: mantém o preço com uma única verdade. |
| D8 | **Precedência T5:** estruturado vale mais que texto livre e documento, e a Naya nunca usa número do texto que contradiga o plano? | Sim. |
| D9 | **Mudanças temporárias** de aula (cancelada hoje, feriado) na primeira versão ou na fatia 5? | Fatia 5. |

## 10. Riscos e limites
- **Automações e horário:** o quadro e as automações compartilham a tabela; a tela avisa e a fatia 1 tem teste de que o envio respeita o horário.
- **Dado desatualizado é pior que dado ausente:** por isso a confirmação datada, o aviso de velhice e o "confirme na recepção".
- **Escopo:** este pacote não cria reserva de aula, não cobra, não integra ERP (a API do EVO/W12 é o futuro, e estas tabelas são o destino natural dessa integração) e não trata várias unidades.
- **Redação das descrições das modalidades:** evitar promessa de resultado e afirmação de saúde; revisão do dono obrigatória antes de ir ao ar.
- **Não verificado:** a tela de catálogo atual aceita criar linha de tipo `plano` sem preço de serviço e sem aparecer na Agenda? A conferir no início da fatia 4.
