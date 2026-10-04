# Auditoria 2 — Contatos, Etiquetas, Exportação, Cérebro e Navegação (proposta, 2026-10-03)

Só análise: nada foi implementado, nenhuma migration, nenhum commit. Princípio: **a Naya pode ser complexa por trás, mas não deve parecer complexa**
(primeiro a ação que a pessoa quer fazer; os recursos avançados depois).

## 0. Fatos verificados no código e no banco
- **Duplicidade exata já é impossível no banco**: índices únicos por empresa em `phone`, `lower(email)` e `cpf` (`contacts_phone_idx`, `contacts_email_idx`, `contacts_cpf_idx`).
  O que gera duplicata de verdade: telefone escrito de outro jeito (+55, sem o 9), a mesma pessoa chegando por canais diferentes (Telegram/Instagram sem telefone),
  contatos só com nome ("Visitante do site"), duas pessoas com o mesmo nome, erros de digitação, e e-mail/telefone diferentes para a mesma pessoa.
- **Há 7 pontos que criam contato, cada um com a sua regra de busca**: canais de entrada (`core.ts`), formulário do site (`site-lead.ts`), página de agendamento,
  página de indicação, "Novo contato" (`createContact`), importação de planilha e o caminho de lead da conversa (`saveLead`). Não existe uma função única de "achar ou criar".
- **`mergeContact` hoje é perigoso**: move só `contact_identities`, `conversations` e `contact_memory` e depois apaga o cadastro antigo. Outras 11 ligações com contato
  somem junto (`appointments`, `automation_runs`, `crm_tasks`, `nps_invites`, `questionnaire_assignments`, `referral_rewards`, `referrals`, `referrers`, `survey_invites`
  são em cascata) ou perdem o vínculo (`nps_responses`, `sales`). Etiquetas, notas e campos do cadastro antigo também não são juntados. (Respostas de questionário
  seguram o apagamento, como combinado.) É um risco real de perda de dados, que hoje roda de forma automática na conversa e no formulário do site.
- **Exportação de Contatos ignora filtros, busca e seleção**: sempre exporta a base toda, com 16 colunas fixas. A de Relatórios só deixa escolher o tipo e o período.
  São dois botões, dois componentes (`ExportButton` e `ReportExportButton`) que só compartilham a lista de títulos.
- **Etiquetas** são `contacts.tags text[]`: a tela de Etiquetas só lista o que já está em uso (renomear/juntar/apagar existem, "criar" não pode existir porque uma
  etiqueta sem contato não tem onde morar).
- **Cérebro**: hoje tem Visão geral, Aprendizado, Perguntas e respostas, Documentos, Treinar (Entrevista + Dados do negócio) e Testar. Documentos alimenta as respostas
  (`brain_documents`/chunks). Não existe fonte de site nem de redes sociais.
- **Navegação**: Radar, Marketing Digital, Satisfação e Cérebro são acordeões no menu lateral, com as mesmas seções em abas no topo (escondidas no computador);
  Configurações usa uma coluna de navegação dentro da página, agrupada. São dois idiomas de navegação.

## 1. Duplicidade de contatos
**Uma função única no servidor** (`resolveContact`) é usada por TODOS os pontos de criação; o banco continua sendo a última barreira (índices únicos).
Ela devolve uma classificação e os candidatos, nunca decide sozinha o que é irreversível.

| Classe | Quando | Exemplos |
|---|---|---|
| **Correspondência forte** | chave de identidade igual, depois de normalizar | telefone (E.164, regra do 9), e-mail, CPF/CNPJ válido, identificador externo de integração (EVO etc.), identidade de canal (Telegram/Instagram) |
| **Possível duplicidade** | sinal parcial, ou chave forte com dados em conflito | nome parecido + mesmos 8 últimos dígitos; nome igual + mesmo e-mail com domínio/usuário parecido; nome igual + mesmo aniversário; telefone igual com nome claramente diferente (família ou empresa dividem número) |
| **Provavelmente novo** | nada acima | só nome (mesmo comum), nada em comum |

Comportamento por origem:
- **Atendente (Novo contato):** a checagem roda enquanto digita (telefone, e-mail, CPF, nome). Forte → **bloqueia** a criação e oferece "Abrir contato existente". Possível → **pede confirmação**
  mostrando os candidatos lado a lado ("Parece que já existe… Abrir / Usar este / Criar mesmo assim"). Novo → cria.
- **IA:** nunca insere contato por conta própria. Chama `resolveContact`: forte → usa o existente (só preenche campos vazios, nunca sobrescreve); possível → **não cria nem junta**: segue a conversa e registra
  uma sugestão de duplicidade para a equipe; novo → cria com origem "IA". A regra fica no código (não só no prompt).
- **Autocadastro (landing, formulário, link):** forte → reconhece e reaproveita **sem mostrar dados do cadastro à pessoa** (privacidade), preenchendo só o que está vazio e **nunca trocando nome ou e-mail
  já existentes** (evita que alguém "sequestre" um cadastro digitando um telefone conhecido). Possível → cria o contato marcado "revisar" e abre uma sugestão. Novo → cria.
- **Importação:** nova etapa de **prévia** antes de concluir: cada linha classificada (novo / já existe / possível duplicado / inválida / repetida na própria planilha), contagens, relatório baixável,
  e uma escolha por classe (ignorar [padrão para forte], completar campos vazios, criar mesmo assim [só possível]).
- **Nunca** fundir automaticamente cadastros existentes. A única fusão automática que continua é a de "visitante sem histórico" em cadastro conhecido por chave forte, e só pela função segura abaixo.
- **Decisão de produto:** manter os índices únicos (um telefone, um contato). Quem divide número com a família usa outro contato sem telefone ou com e-mail; um "contato relacionado/responsável" fica para depois (P2).

**Fusão segura (`merge_contacts`, função de banco, transacional, com permissão e registro):**
- Tela "Mesclar contatos": os dois lado a lado, escolha de quem permanece, campo a campo (padrão: o que permanece vence; vazios são preenchidos), **prévia do que vai mudar** (quantos agendamentos, conversas, indicações, pesquisas…).
- Move **todas** as ligações listadas na seção 0, junta etiquetas, anexa notas, preserva datas; trata conflitos (ex.: o mesmo contato indicador no mesmo programa).
- **Histórico protegido (respostas e aceites de questionário):** a evidência não muda de dono (é imutável). O cadastro antigo **não é apagado**: fica marcado como "mesclado em X" (`merged_into`, `merged_at`, `merged_by`), some das listas e libera telefone/e-mail/CPF
  (guardados no registro da fusão). A ficha do contato que permanece mostra "Histórico do cadastro anterior" com permissão própria. Nada se perde, nada precisa ser alterado em registro imutável.
- Registro de auditoria (`contact_merge_log`: quem, quando, o que foi movido, retrato dos campos do cadastro antigo) e **desfazer** simples enquanto nada novo depender dele (P2).
- `mergeContact` atual passa a chamar esta função (ou recusar), nunca mais "mover 3 coisas e apagar".

## 2. Ações ao selecionar contatos
Barra contextual, só aparece com seleção: **"12 selecionados · Etiquetas ▾ · Enviar questionário · Iniciar campanha · Exportar · Mais ▾ · ✕"**. Mostra sempre o **escopo**
("12 selecionados" ou "todos os 1.240 do filtro", como já existe). Arquitetura: a seleção já devolve o *snapshot* (ids ou "todos do filtro menos exceções"); cada ação é uma ação de servidor que resolve os ids em lotes,
é idempotente, devolve um resumo ("11 feitos, 1 ignorado: sem e-mail"), pede confirmação acima de um limite e registra auditoria. No início algumas processam um por vez.

| Ação | Prioridade | Observação |
|---|---|---|
| Adicionar / remover etiqueta, **criar etiqueta na hora** | **P0** | combobox com busca e "Criar 'vip-2026'"; com "Desfazer" |
| Exportar selecionados | **P0** | já abre o diálogo de exportação com o escopo "Selecionados (N)" |
| Atribuir responsável | P1 | |
| Alterar etapa do funil / temperatura | P1 | |
| Iniciar campanha com os selecionados | P1 | abre o criador de campanhas com o público = seleção (reaproveita a audiência existente) |
| Enviar questionário | P1 | um por vez agora; em lote só com fila e limites |
| Mesclar (2 selecionados) | P1 | atalho para a tela de fusão |
| Enviar mensagem em massa | P2 | passa pela estrutura de campanhas (descadastro, horário silencioso, limites, modelo aprovado), não direto |
| Alterar "recebe mensagens" (status) | P2 | cuidado com consentimento |
| Excluir | **não** | contatos com histórico não se apagam; a central de direitos tratará |

## 3. Etiquetas como recurso do CRM
Uma tabela `tags` (registro): nome, nome normalizado (sem acento, minúsculo, espaços únicos — "VIP", "vip " e "Vip" são a mesma), cor, descrição, origem (usuário/IA/importação), arquivada.
Os contatos continuam guardando a lista de nomes (índice GIN para busca rápida); a migração para uma tabela de ligação fica para depois, só se o volume exigir.
- **Criar etiqueta**: botão na tela de Etiquetas (nome, cor, descrição) **e** dentro da seleção de contatos; ao digitar, sugere a existente parecida ("já existe 'vip'").
- **Renomear**, **Juntar com…** (explícito, com prévia das contagens), **Arquivar** (some do seletor, continua nos contatos) e **Excluir** (mostra o uso antes).
- **Uso**: quantos contatos, quais máquinas/campanhas/filtros salvos usam a etiqueta. Excluir uma etiqueta em uso por uma Máquina ligada exige confirmação reforçada ou é bloqueado.
- **Duplicidade de nomes**: impedida pelo nome normalizado. Etiquetas criadas pela IA entram no registro com origem "IA" e podem ser revistas.
- P0: botão Criar + registro + criação pela seleção + uso. P1: cor, descrição, arquivar, uso detalhado. P2: ligação normalizada, etiquetas por tipo (sistema/automação).

## 4. Exportar contatos
O botão passa a se chamar **Exportar contatos** e abre um painel, não baixa direto:
1. **Quais contatos**: ○ Selecionados (N) [se houver] · ○ Todos os resultados do filtro atual (M) [mostra os filtros como chips] · ○ Todos os contatos (T). Padrão: selecionados, senão o filtro. Acima de 1.000 mostra "isto vai baixar 12.458 contatos" e exige confirmação.
2. **Campos** (agrupados): Identificação (nome, telefone, e-mail, CPF), Relacionamento (etiquetas, etapa, temperatura, responsável, origem/anúncio, canal), Datas (cadastro, última conversa, aniversário), Localização (cidade, bairro), Consentimento (recebe mensagens), Satisfação (nota); "unidade" quando existir. Modelos prontos ("Básico", "Completo", "Para campanha") e lembra a última escolha.
   Campos sensíveis (CPF, aniversário) ficam desmarcados por padrão. **Dados de questionários nunca aparecem aqui.**
3. **Período** opcional ("cadastrados entre…", "última atividade entre…"), recolhido em "Mais filtros".
4. **Prévia** (5 linhas + total), **nome do arquivo** sugerido (contatos-empresa-data) e **formato** (CSV para Excel; XLSX em P1).
- Respeita **filtros, busca, etiqueta e seleção** da tela (hoje ignora todos). Registra **quem exportou, quando, quantos e quais campos** (auditoria, P1) e pode ter permissão própria "Exportar dados" (P1).

## 5. Relatórios → um sistema de exportação só
Um conceito de **"conjunto de dados"** (dataset) + um painel único (`ExportDialog`) + um endpoint único + um construtor de arquivo. Cada dataset declara: campos (com grupo, rótulo, padrão marcado, sensibilidade), filtros possíveis, se tem período, se aceita seleção.
- Datasets: Contatos, Conversas, Agendamentos, Satisfação (hoje "planilhas por tela") e as tabelas de relatório (Mês a mês, Por canal, Por profissional, Por serviço).
- **Contatos → Exportar contatos**: abre o painel já no dataset Contatos, com escopo (selecionados/filtro/todos).
- **Relatórios → "Exportar dados"** (ação com verbo): primeiro escolhe o dataset (cartões), depois o mesmo painel: campos/colunas, período (7/30/90 dias, ano, personalizado), filtros do dataset (canal, profissional, situação), **agrupamento** só nos agregados (por mês/semana/canal/profissional), prévia, nome do arquivo, formato.
- Compartilha: seletor de campos, período, prévia, nome, formato, auditoria. Muda: o escopo "selecionados" só existe em Contatos; agrupamento só nos agregados.

## 6. Botões de Contatos ("+")
**Concordo em remover.** Hoje aparecem "+ Novo contato (cadastro manual)" e "+ Importar contatos (planilha)" (e a exportação se chama "Baixar planilha"). O "+" repete o verbo, os parênteses são ruído e as duas
caixas abrem formulários grandes empurrando a tabela. Proposta: no cabeçalho, **Novo contato** (botão principal, abre um painel com a checagem de duplicidade), **Importar** e **Exportar contatos** (botões secundários).
Mudança trivial, sem risco; entra no primeiro lote P0 (não alterei nada agora, como pedido).

## 7, 8, 9, 11. Cérebro da IA e "Treinar a Naya"
**Conceito:** o Cérebro é *o que a Naya sabe*; o conhecimento entra por **fontes**, passa por **revisão** e só então vale (Detectar → Sugerir → Revisar → Aprovar → Publicar), com a origem sempre registrada.

| Fonte | Como entra | Revisão | Prioridade |
|---|---|---|---|
| Dados do negócio / Entrevista (informado por você) | formulário ou conversa | você aprova ao responder | existe |
| Perguntas e respostas | digitadas | você escreve | existe |
| Aprendizado (conversas e respostas da equipe) | detectado | fila de revisão | existe (evolui: frequência, agrupamento, fonte) |
| **Site** | a Naya lê as páginas públicas do site da empresa, relê de tempos em tempos | sugestões para aprovar; mostra a página de origem e a data | P2 |
| **Redes sociais** (bio, destaques, posts) | só por API oficial, com conexão do usuário | sugestões para aprovar | P2 |
| Conversas aprovadas (exemplos de respostas boas) | você marca na conversa | já é aprovado por quem marcou | P2 |
| Serviços e preços | **vêm do banco, não são texto aprendido** | — | existe |
| ~~Documentos~~ | **sai** como fonte direta | — | P0 (decisão abaixo) |
| **Questionários** | **nunca** (regra obrigatória, já protegida por teste) | — | proibido |

- **Documentos (P0):** remover do menu e impedir novos envios. Decisão necessária sobre os documentos que já estão no Cérebro e respondem hoje: manter funcionando só leitura até a empresa converter em Perguntas e respostas (recomendado), ou desativar.
- **Redes sociais** são uma **fonte dentro de "Treinar a Naya"**; a **conexão** da conta mora em Configurações → Canais (uma conexão só serve ao atendimento e ao aprendizado).
- **Nome:** concordo com **"Treinar a Naya"** (orientado ao benefício).
- **"Testar" → Opção A (recomendada): dentro de Treinar a Naya**, como o último passo do mesmo caminho (ensinar → conferir). Sozinho, "Testar" não diz o que está sendo testado e separa a conferência do ensino; dentro, o resultado vira ação ("a Naya errou isto → ensinar agora").
  Nome: **"Testar a Naya"** (a Prova e o simulador). A Opção B não se sustenta: não há uma função distinta que justifique outro menu.
- **Estrutura proposta do Cérebro da IA** (uma área com navegação interna, ver seção 12): **Visão geral** · **Treinar a Naya** [Dados do negócio · Perguntas e respostas · Aprendizado · Site e Redes sociais (em breve)] · **Testar a Naya**.

## 10. Nomenclatura
Regra: **ações em verbo (Gerar, Exportar, Importar, Enviar, Criar, Testar, Treinar); áreas e listas em substantivo (Histórico, Atas, Respostas, Etiquetas)**.
- "Ata de reunião" → **Gerar ata de reunião** (ação); a lista passa a **Atas anteriores**. Hoje não é item do menu: é um cartão e um link na tela de Relatórios.
- "Baixar planilha" → **Exportar dados** (Relatórios) e **Exportar contatos** (Contatos). "Gerar relatórios e histórico" → **Gerar relatório** + **Histórico**.
- "Treinar" → **Treinar a Naya**; "Testar" / "Testar o Cérebro" → **Testar a Naya**. "Criador de campanhas/artes" seguem como nomes de ferramenta. "Novo contato" fica (padrão "Novo X").

## 12. Navegação principal — uma linguagem só
**Por que Configurações ficou mais natural:** (1) mostra o mapa inteiro de uma vez, com títulos de grupo, sem clicar para revelar; (2) a navegação mora na própria página, em coluna estável, e não dentro do menu lateral; (3) não há estado aberto/fechado;
(4) todos os itens têm o mesmo peso; (5) no celular vira abas. **O que incomoda nos acordeões:** escondem opções atrás de um clique, deixam o menu lateral comprido quando abertos (Radar tem 6), duplicam as abas do topo (que escondemos no computador, então a navegação muda entre computador e celular) e são um segundo idioma.

**Proposta — três padrões, com regra de escolha:**
1. **Item simples** (uma tela): Dashboard (não muda), Conversas, Agenda, Máquinas, Questionários, Relatórios, **Naya via MCP (continua destacado)**.
2. **Área com navegação interna** (o padrão de Configurações, reaproveitando o componente): o menu lateral tem **uma linha só** por área, sem seta; dentro da página, uma **coluna de seções** (≥ computador) ou **abas** (celular), com títulos de grupo quando passa de 5 itens.
   Vale para Radar, Marketing Digital, Satisfação (NPS), Cérebro da IA e Configurações. Coluna recolhível (kanban do Funil precisa de largura).
3. **Menu expansível:** reservado para o futuro, sem uso hoje.
Regra: ≥ 3 seções que se alternam e são substantivos distintos → padrão 2; senão padrão 1; no máximo ~7 seções por área (acima, agrupar com títulos); seções por frequência de uso; com checagem de permissão por seção.
Crescimento: funcionalidades novas entram como **seções de uma área existente** (Pendências → Radar; Duplicados → Radar/Contatos; Aprendizado → Cérebro); só um novo "trabalho a fazer" vira item novo no menu (teto prático de ~12 linhas).
Atalho para quem quer ir direto: o item abre a **última seção visitada**; a busca do menu (⌘K) continua levando a qualquer seção.
Custos: perde o clique direto da barra lateral até uma seção (mitigado como acima) e a coluna usa ~220 px de largura (já aceita em Configurações). Ganhos: menu lateral sempre curto e previsível, uma só navegação para computador e celular, remove o truque de CSS das abas escondidas e o código dos acordeões.

## 14. Prioridades
**P0 — essencial**
1. Fusão segura: `merge_contacts` (todas as ligações, etiquetas, notas, auditoria, "mesclado em"), `mergeContact` passa a usá-la. *(corrige o risco de perda de dados)*
2. Serviço único `resolveContact` em todos os 7 pontos de criação + classificação forte/possível/novo; IA sem criar contato por conta própria.
3. Duplicidade no "Novo contato" (aviso na hora) e **prévia na importação**.
4. Etiquetas: registro + botão **Criar etiqueta** + criação/aplicação pela seleção + ação em lote **Etiquetas**.
5. **Exportar contatos** com campos, escopo (selecionados/filtro/todos) e filtros respeitados.
6. Nomenclatura: tirar o "+", "Exportar contatos", "Treinar a Naya", "Gerar ata de reunião".
7. Cérebro: parar de aceitar **Documentos** novos (decidir o destino dos existentes).

**P1 — importante**
Fila "Possíveis duplicados" (Radar → Contatos); mais ações em lote (responsável, etapa, temperatura, campanha, questionário, mesclar); **exportação unificada** com Relatórios (dataset + painel único); XLSX; auditoria e permissão de exportação;
Testar dentro de Treinar a Naya; nova navegação por áreas (coluna de seções) em Radar, Marketing, Satisfação e Cérebro; etiquetas com cor/descrição/arquivar/uso; identificadores externos de integrações (EVO) quando houver a primeira integração.

**P2 — evolução**
Site e Redes sociais como fontes; importação em segundo plano (> 500 linhas); mensagem em massa; contato relacionado/telefone compartilhado; etiquetas normalizadas em tabela de ligação; correspondência aproximada por trigramas; desfazer fusão; painel de qualidade dos dados.

## 11 (dependências) e 12 (riscos)
- Migrations (todas aditivas): `merge_contacts` + `contact_merge_log` + `contacts.merged_*`; `tags`; (depois) `contact_external_ids`; `export_log`. Nenhuma quebra de rota.
- A prévia de importação e o aviso do "Novo contato" dependem do `resolveContact`; as ações em lote dependem do registro de etiquetas (para criar etiqueta na hora).
- Riscos: falso positivo de duplicidade irritar a recepção (por isso só o forte bloqueia); fusão errada (por isso prévia, auditoria e desfazer); exportação acidental (escopo explícito, confirmação acima de 1.000, auditoria);
  remover Documentos sem plano para os existentes (mudaria respostas hoje); mudar a navegação pela segunda vez em pouco tempo (sugestão: fazer uma única vez, depois de aprovado o desenho, mantendo as rotas).
- **Questionários continuam fora de tudo isto**: nunca em duplicidade por conteúdo, exportação genérica, Cérebro, aprendizado ou IA.

## Decisões que preciso de você
1. Manter **um telefone = um contato** (índice único) e tratar famílias depois? (recomendado: sim)
2. Fusão: aprova o "cadastro antigo fica marcado como mesclado" quando houver questionário, em vez de apagar?
3. Visitante do site sem histórico: pode continuar sendo fundido automaticamente por chave forte (pela função segura)?
4. **Documentos já enviados ao Cérebro**: manter só leitura até converter (recomendado) ou desativar já?
5. Navegação: aprova trocar os acordeões por **áreas com coluna de seções** (Configurações como modelo), mantendo Dashboard simples e o MCP em destaque?
6. Exportação: aprova uma permissão própria "Exportar dados" e o registro de quem exportou?
7. Ordem: começar pelo lote P0 (itens 1 a 3 primeiro, por causa do risco de perda de dados)?
