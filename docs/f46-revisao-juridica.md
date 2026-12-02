# F46 — Minuta de revisão jurídica (documento interno)

> **Status:** preparatório, de 13/10/2026. **Não é parecer jurídico, não é aprovação profissional e não autoriza a publicação** da Política de Privacidade (`src/app/privacidade/page.tsx`, branch `docs/f46-politica-privacidade`). Foi escrito a partir do código e dos documentos do repositório. Nenhuma lei, artigo ou entendimento de órgão é citado de propósito: a base normativa deve ser indicada pelo advogado.

## Escopo e limitações

- Cobre a Política de Privacidade da Naya.ia. Os Termos de Serviço e o acordo de tratamento de dados são entregas à parte.
- Fontes: código, migrações, `docs/FALTA.md` (linhas da F08 e da F46), `docs/BACKUP.md`, `docs/PERFORMANCE.md`, `vercel.json` e `.github/workflows/backup.yml`.
- Não houve acesso a painéis de fornecedores, a variáveis de ambiente nem a contratos. O que depende disso está marcado `PENDENTE DE EVIDÊNCIA`.
- Legenda: `CONFIRMADO` (sustentado por evidência existente) · `PROPOSTA` (recomendação para decisão institucional) · `VALIDAÇÃO JURÍDICA` (depende de profissional habilitado) · `PENDENTE DE EVIDÊNCIA` (não confirmável com as fontes acessíveis).

## 1. Papéis de controlador e operador

- **O que o produto faz:** a empresa cliente usa a Naya.ia para atender os próprios clientes; o texto da política diz que a Naya.ia trata os dados "em nome da empresa e segundo as instruções dela". `CONFIRMADO` como descrição do funcionamento (cada empresa tem seus dados isolados, configura a IA, a chave do provedor de IA e os canais).
- **Hipótese de trabalho:** empresa cliente como controladora e Naya.ia como operadora no atendimento; a Naya.ia pode ser controladora de tratamentos próprios (segurança, contas dos usuários da empresa, cobrança). `VALIDAÇÃO JURÍDICA`.
- **A validar:** se o Azure, o gateway não oficial e os provedores de IA são suboperadores (a linha da F46 em `FALTA.md` já os trata assim, como hipótese); quem responde perante o titular em cada situação; se a Naya.ia precisa de encarregado designado. `VALIDAÇÃO JURÍDICA`.
- **Observação factual:** pela decisão D0 (CLAUDE.md), a IA de cada empresa usa a chave da própria empresa, e embeddings e voz/tradução usam chaves da plataforma. Isso pode influenciar a análise dos papéis. `CONFIRMADO` (decisão registrada); a consequência jurídica é `VALIDAÇÃO JURÍDICA`.

## 2. Bases legais por categoria de tratamento

Nenhuma base definitiva é declarada. A política hoje diz apenas que a base depende da finalidade definida pela empresa. Categorias a analisar, todas `VALIDAÇÃO JURÍDICA`:

| Categoria | O que o sistema faz (CONFIRMADO) | Observação |
|---|---|---|
| Cadastro e identificadores de canal | Nome, foto, telefone/ID no canal, e-mail | O consentimento do canal é registrado em `contacts` (`consent_at`, `consent_channel`) |
| Mensagens, áudios, imagens, transcrições | Guardados no histórico; áudio em bucket privado | Texto livre pode conter qualquer dado pessoal |
| Agendamentos, vendas | Registrados pela empresa; vendas sem tela de faturamento | Vendas permanecem após exclusão de contato, sem vínculo |
| Pesquisas e NPS (notas e comentários livres) | Ligados ao cadastro; apagados com o contato | Comentário livre pode conter dado sensível |
| Questionários e registro de aceite | Respostas e aceite (texto exato, data, IP, dispositivo) | Aceite simples, "NÃO é assinatura qualificada" (comentário da migração) |
| Mensagens automáticas e e-mails | Janela, horário silencioso, opt-out (SAIR/descadastro) | Base para contato ativo a definir |
| Segurança e métricas de uso | Registros de funcionamento, consumo de IA | Tratamento próprio da Naya.ia a classificar |

## 3. Dados potencialmente sensíveis (PAR-Q e anamnese)

- **Fato:** um questionário pode reunir dados de saúde conforme o que a empresa configurar; a política já avisa isso. `CONFIRMADO`.
- **Fato:** a IA é instruída a não pedir nem comentar dados de saúde (`src/lib/ai-prompt.ts`) e a memória do cliente não guarda saúde (`src/lib/memory-rules.ts`). Isso é uma instrução ao modelo, **não** um bloqueio técnico: se o titular escrever dado de saúde, ele fica no histórico e é enviado ao provedor de IA em uso. `CONFIRMADO`.
- **A validar:** base legal para dados de saúde coletados por questionário; se o envio de trechos ao provedor de IA exige tratamento específico; necessidade de aviso ou consentimento específico; retenção. `VALIDAÇÃO JURÍDICA`.
- **Proposta:** a empresa cliente deve ser a responsável por definir e justificar o questionário de saúde; a Naya.ia deve documentar isso no acordo de tratamento. `PROPOSTA`.

## 4. Exclusão da F08 versus preservação de consentimentos, opt-outs e aceites

- **O que a F08 apaga (CONFIRMADO, `docs/FALTA.md` e código):** o cadastro e duplicados arquivados; `consent_at`, `consent_channel` e `opted_out_at` (campos do cadastro); respostas de questionários e o registro de aceite; pesquisas e NPS; agenda, tarefas, automações, e-mails individuais; indicações e recompensas; memória da IA; identidades de canal; registros de mesclagem e de resolução; foto de perfil.
- **O que a F08 preserva (CONFIRMADO):** conversas, mensagens, notas, resumos e mídias (passam a "Contato excluído"); vendas sem vínculo; e uma trilha de auditoria (`contact_deletion_log`) com id técnico, quem, quando e contagens, sem dado pessoal.
- **Conflito a registrar:**
  1. Não sobra evidência do consentimento nem do aceite do questionário depois da exclusão. Se houver necessidade de provar o consentimento, ele não existe mais. `VALIDAÇÃO JURÍDICA`.
  2. Não sobra o registro de opt-out. Se o mesmo número voltar a escrever, ele entra como contato novo, sem o histórico de ter pedido SAIR. Pode surgir contato ativo indevido. `VALIDAÇÃO JURÍDICA`.
  3. O texto livre preservado pode conter dados pessoais do titular, apesar do pedido de exclusão. `VALIDAÇÃO JURÍDICA`.
- **Decisão de produto preservada:** a F08 não será alterada para acomodar a política. Se o jurídico concluir que é preciso manter um registro mínimo (por exemplo, apenas um indicador de opt-out), isso seria uma mudança futura e separada, com decisão do responsável. `PROPOSTA` (não aprovada).
- **Política:** descreve com precisão o que é apagado e o que é preservado e não promete apagar conversas, notas, resumos, mídias ou vendas. `CONFIRMADO`.

## 5. Preservação de texto livre, mensagens, notas, mídias e dados que possam conter informações pessoais

- Mensagens, notas, resumos e mídias são preservados de propósito após a exclusão do contato (limite conhecido e aceito na F08). `CONFIRMADO`.
- Não há ferramenta para o titular ou para a empresa apagar uma mensagem específica por pedido de exclusão. Não verificado se a tela permite. `PENDENTE DE EVIDÊNCIA`.
- Avaliar se a preservação se justifica (por exemplo, para o histórico da empresa) e como informar o titular. `VALIDAÇÃO JURÍDICA`.

## 6. Retenção

| Item | Situação | Classificação |
|---|---|---|
| Contatos, conversas, respostas | Sem apagamento automático por prazo | `CONFIRMADO` |
| Fotos do criador de artes sem uso | Limpeza diária após 60 dias sem uso (cron `limpeza-fotos-artes`) | `CONFIRMADO` |
| Backups do banco | Diários, cifrados (age), artefato do GitHub Actions por 30 dias (`retention-days: 30`) | `CONFIRMADO` |
| Dados excluídos nos backups | Podem permanecer até o backup expirar | `CONFIRMADO` (consequência do desenho) |
| Prazo para respostas de pesquisa/NPS | Indefinido | `PROPOSTA` (decisão do responsável) |
| Prazo para registros de aceite | Indefinido | `PROPOSTA` (decisão do responsável) |
| Prazo do histórico de conversas | Indefinido | `PROPOSTA` (decisão do responsável) |
| Retenção nos provedores (IA, Azure, Resend, Meta, gateway) | Não levantada | `PENDENTE DE EVIDÊNCIA` |
| Logs do servidor | Não levantados | `PENDENTE DE EVIDÊNCIA` |

Quais prazos adotar e se são exigíveis: `VALIDAÇÃO JURÍDICA`.

## 7. Direitos dos titulares, canal e capacidade real de execução

- **Existe hoje (CONFIRMADO):** SAIR na conversa; descadastro por e-mail; exclusão manual pelo dono, na ficha do contato (permissão `excluir_contatos`, que só o dono tem, salvo concessão); exportação de contatos, conversas, agenda e satisfação pela empresa (permissão `exportar_dados`, com auditoria); a IA não exclui dados.
- **Não existe hoje:** canal próprio da Naya.ia para o titular; fluxo em que o titular peça acesso, correção ou portabilidade direto à Naya.ia; autenticação das solicitações; prazo de resposta definido. `CONFIRMADO` (ausência no código acessado) com `PENDENTE DE EVIDÊNCIA` para processos manuais fora do sistema.
- **A validar:** como confirmar a identidade de quem pede (um número de telefone não prova identidade); quais pedidos a Naya.ia atende e quais repassa à empresa; prazos. `VALIDAÇÃO JURÍDICA`.
- **Responsável pelo atendimento inicial e canal:** `XXX` (marcador interno; decisão do responsável pendente). Ver `docs/f46-decisoes-institucionais.md`.

## 8. Fornecedores, transferências internacionais e regiões não confirmadas

- Região confirmada: Vercel `gru1` e Supabase `sa-east-1`. `CONFIRMADO`.
- Região **não** confirmada: Azure Speech, Azure Translator (e este usa o endpoint global), Resend, Google, Anthropic, OpenAI, Meta, GitHub (backups) e o gateway. `PENDENTE DE EVIDÊNCIA`.
- A política não afirma localização nem garantia de transferência internacional, e avisa que outros prestadores podem tratar dados fora do Brasil. `CONFIRMADO`.
- Mecanismo e base para eventual transferência internacional, e papéis dos fornecedores: `VALIDAÇÃO JURÍDICA`.
- Inventário completo: `docs/f46-inventario-infraestrutura.md`.

## 9. Identificação institucional

- Razão social: `XXX`. CNPJ: `XXX`. Canal de privacidade: `XXX`. Responsável pelo atendimento inicial: `XXX`. São marcadores internos, não dados reais. `PENDENTE DE EVIDÊNCIA` (dados não informados). O texto público do rascunho os exibe assim, para que a política não seja publicada por engano.
- **Endereço: decisão expressa do responsável de não incluir endereço na política, declarando assumir esse risco.** A política não contém endereço, nem substituto (fiscal, comercial, virtual ou caixa postal). Registra-se o tema para avaliação profissional (se a ausência de endereço de contato afeta a identificação do agente de tratamento, a aceitação por plataformas como a Meta ou outras obrigações). A decisão não é revertida nem tratada como conforme. `VALIDAÇÃO JURÍDICA`.

## 10. Declarações institucionais que exigem confirmação do responsável

- "Não vendemos seus dados e não usamos suas conversas para anúncios": não verificável pelo código; no rascunho está marcada `[CONFIRMAR COM O RESPONSÁVEL]`. `PENDENTE DE EVIDÊNCIA`.
- "Eles recebem apenas o necessário para a função de cada um": princípio declarado, não auditado. `PENDENTE DE EVIDÊNCIA`.
- Existência do aviso de privacidade na primeira mensagem: só há um comentário em `src/lib/core.ts`. `PENDENTE DE EVIDÊNCIA`.
- Uso de IA: Google (Gemini) tem uso comprovado nas evidências levantadas; Anthropic e OpenAI estão disponíveis, sem chamadas registradas no período consultado. A política diz exatamente isso. `CONFIRMADO` (nesse período; reavaliar antes de publicar).

## 11. Pontos para validação por advogado antes da publicação

1. Papéis (controladora/operadora) por tratamento e a situação de cada fornecedor como suboperador.
2. Bases legais por categoria, inclusive contato ativo (mensagens automáticas, pesquisas, e-mails).
3. Dados de saúde (PAR-Q, anamnese, comentários livres) e o envio de trechos ao provedor de IA.
4. Conflito da F08: exclusão de consentimento, opt-out e aceite versus necessidade de prova; contato que volta depois de pedir SAIR.
5. Preservação do texto livre, de notas, resumos, mídias e vendas após a exclusão.
6. Prazos de retenção (dados ativos, respostas, aceites, logs, backups, fornecedores).
7. Atendimento aos titulares: canal, autenticação, prazos, quem responde.
8. Transferência internacional e regiões ainda não confirmadas.
9. Ausência de endereço na política e eventual necessidade de outra forma de identificação.
10. Texto final da política, do acordo de tratamento de dados e dos Termos de Serviço.
