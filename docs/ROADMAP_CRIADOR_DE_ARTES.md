# Criador de artes da Naya — roadmap e decisões (análise de 2026-10-02)

> **Atualizado em 19/10/2026 (F43).** Este documento é a **análise de 02/10/2026**, mantida como registro. O criador de artes **foi
> construído depois, mas de outro jeito** (conferido no código da `main`):
>
> - **Existe:** tela Campanhas → Artes (criar, editar com prévia ao vivo, legendas por canal e envio como campanha); **Meus modelos**
>   (`art_templates`, migration `20261121000001`: o modelo é o próprio conteúdo da arte em `jsonb`, mais a lista de campos variáveis e os
>   destinos; `client_id` obrigatório); a **IA da empresa escolhe o modelo pronto e escreve os campos** (`src/lib/art-model-pick.ts`, dentro
>   do teto de gasto; criar a arte nunca depende da IA); **PNG renderizado no servidor com Satori/`next/og`** (`src/lib/art-render.tsx`, rota
>   `/arte/[id]`); **PPTX no navegador** (`src/lib/art-pptx.ts`, com `pptxgenjs`); preparo da foto de fundo (`src/lib/photo-prep.ts`); limpeza
>   diária das fotos sem uso há mais de 60 dias (job `limpeza-fotos-artes`).
> - **NÃO foi construído (as decisões "Editor" e "Modelo de dados" abaixo NÃO foram seguidas):** Konva e react-konva (não estão no
>   `package.json`), o JSON de cena próprio com `schemaVersion` e a coluna `scene`, o editor de nós (mover, rotacionar, camadas, desfazer),
>   modelos oficiais da Naya (`client_id` anulável), renderização a partir da cena, a integração com a conta do Canva (OAuth) e o MCP do Canva.
> - O roadmap geral (`docs/FALTA.md`) lista o Criador de Artes como entregue. O texto abaixo é a análise original e **não** descreve o
>   estado atual.

Este documento registra a análise e a recomendação para o criador de artes integrado (IA + modelos reutilizáveis + editor simples +
exportação), com a premissa financeira do projeto.

## Premissa financeira (regra do projeto)
A Naya está no começo e quase sem orçamento. Toda decisão prioriza, nesta ordem: ferramentas gratuitas e
open source com uso comercial livre, processamento no navegador, infraestrutura gratuita ou muito barata,
nada de SaaS pago quando houver alternativa boa, e o essencial primeiro — sem criar dívida técnica que force
reconstruir tudo. "Começar barato, simples e inteligente; escalar conforme a receita."

## Veredito
Implementar, com escopo enxuto. O diferencial é **modelo com variáveis + IA que preenche + dados da própria
Naya (Agenda, Cérebro, Kit da marca) + envio (campanha de WhatsApp)**, não o editor. Risco real: virar "um
Canva pior". Não investir em recurso de editor que o Canva faz melhor.

## Decisões
| Item | Decisão |
|---|---|
| Editor | **Konva + react-konva** (MIT). Fixar `react-konva@19.2.x`: a 19.3 exige React ≥19.3 e o projeto usa 19.2.8 |
| Modelo de dados | **JSON de cena próprio da Naya** (versionado, `schemaVersion`), não o JSON da biblioteca. Cores podem apontar para a marca (`$brand.primary`); o logo é um nó que referencia o kit |
| Armazenamento | `scene jsonb` em `content_arts` (nula = arte antiga, continua no Satori) + tabela `art_templates` (`client_id` anulável: no futuro, modelos oficiais da Naya) + buckets `artes` e `marca` |
| IA | A IA já conectada por empresa, com saída estruturada. Sem IA: formulário das variáveis |
| Exportação | No navegador (PNG/JPG em alta resolução via `toDataURL`/`toBlob`; PPTX via `pptxgenjs`, que já existe) |
| Canva — Fase 1 | "Baixar PPTX/PNG e importar no Canva" (já funciona nos relatórios) |
| Canva — Fase 2 | Connect API + OAuth 2.0 PKCE, por usuário |
| MCP do Canva | **Não, por ora** |
| Polotno (pago, proprietário) | Só quando houver receita e a interface estilo Canva for requisito |
| Custo | R$ 0 inicial e R$ 0 incremental/mês (sujeito às cotas dos planos atuais de Supabase e Vercel) |

## Como a IA e os modelos funcionam
- **A IA nunca posiciona nada livremente.** Ela escolhe (modelo ou receita de layout) e preenche valores; o
  código faz o layout. Assim ela não destrói o design.
- **Cena:** `{ schemaVersion, formato:{w,h}, fundo, nós:[{ id, tipo: texto|imagem|logo|forma, x, y, w, h,
  rotação, camada, estilo… }] }`.
- **Variáveis:** cada nó tem `papel: fixo | variável | substituível`. Texto aceita tokens (`AULA DE {{aula}}`).
  O modelo guarda a lista (`chave`, rótulo, obrigatório, tamanho máximo). Camadas: MODELO → VARIÁVEIS →
  CONTEÚDO → ARTE FINAL. Primeira versão: o nó inteiro como variável, mais tokens.
- **Pedido → arte:** enviar à IA a lista de modelos (nome, descrição, variáveis) e o pedido; saída
  `{ modeloId | null, valores, confiança }`. Datas relativas ("amanhã") são resolvidas pelo código, no fuso da
  empresa. Confiança baixa: mostrar 3 modelos para escolher. O formulário preenchido é sempre o caminho garantido.
- **Criar do zero com IA:** a IA escolhe uma "receita" (os 5 modelos atuais convertidos em geradores de cena) e
  preenche os textos. Layout totalmente livre fica para depois, com guardas (grade normalizada, margens, ajuste
  de texto ao quadro, teste de contraste, retorno à receita se inválido).
- **Validação:** esquema validado antes de virar objeto (`zod` ainda não é dependência direta; ou validador manual
  como o `cleanContent`).

## Imagem de fundo
- Padrão: detectar a proporção e sugerir o formato mais próximo (Feed 4:5, Quadrado, Stories, Paisagem, A4) ou
  "Personalizado" com a proporção da foto. O formato continua trocável depois (o fundo é um objeto da cena).
- `cover` por padrão, `contain` opcional; guardar o ponto de foco (deslocamento e escala).
- Reduzir no navegador para no máximo ~2560 px no lado maior e recodificar em JPEG/WEBP (~0,85) antes do upload.
  Nunca ampliar; avisar se a foto for menor que o formato. Corrigir orientação EXIF.

## Fases
- **Fase 1 (R$ 0):** editor enxuto, modelos com variáveis, IA que preenche, exportação no navegador, PPTX/PNG para
  o Canva.
- **Fase 2 (primeiras vendas):** renderização no servidor a partir da cena (automações sem navegador, ex.: aviso
  de falta de energia), modelos oficiais da Naya, OAuth + importação no Canva, IA com layout mais livre.
- **Fase 3:** modelos compartilhados e por escopo, Polotno se a receita justificar, mais integrações.

## Primeira versão (entra)
1. Criar do zero ou usar um modelo.
2. Enviar fundo (detecção de proporção + recorte).
3. Editor enxuto: texto, imagem, logo e formas; mover, redimensionar, rotacionar, duplicar, excluir, frente/trás,
   desfazer/refazer; fonte (as 6 do kit), tamanho, cor e alinhamento.
4. Pedir para a IA: escolhe a receita ou o modelo e preenche as variáveis.
5. Salvar como modelo, marcando fixo/variável/substituível.
6. Meus modelos → formulário de variáveis → arte.
7. Exportar PNG/JPG e PPTX.
8. As 5 receitas atuais viram geradores de cena, para as artes antigas abrirem no editor novo.

Fluxo ideal: primeiro botão **"Descreva o que você precisa"** (IA + modelo), com "Meus modelos" e "Do zero" ao
lado. O editor abre já com a arte pronta; Exportar e Enviar (campanha de WhatsApp) no mesmo lugar.

## Não fazer agora
Editor completo estilo Canva (grupos, guias de alinhamento, painel de camadas, máscaras); IA com layout totalmente
livre; geração de imagem por IA dentro do editor (hoje a Naya só escreve o prompt para uso externo); modelos
sazonais da Naya (Natal, Black Friday…) antes de existir cliente usando modelos próprios; compartilhamento e
escopos de modelos; OAuth e MCP do Canva; vídeo/GIF; colaboração em tempo real. Multisseleção, guias de
alinhamento e painel de camadas: versão 1.1.

## Complexidade
Baixa: canvas, imagem de fundo, arrastar/redimensionar/rotacionar, camadas e desfazer/refazer, salvamento,
exportação PNG/JPG, biblioteca de modelos (dado). Média: edição de texto (textarea sobreposto), modelos e
variáveis, IA preenchendo modelo, compartilhar modelos, renderização no servidor, OAuth do Canva (média-alta).
Alta: IA gerando layout livre.

## Canva (verificado na documentação oficial em 2026-10-02)
- **Custo:** as Connect APIs são gratuitas para construir; certos tipos de API exigem plano pago do usuário.
- **Autenticação:** OAuth 2.0 com PKCE (SHA-256); escopos pedidos um a um; refresh token de uso único (guardar o
  novo com trava). Criar e importar: escopo `design:content:write`. Limite: 20 requisições/min por usuário;
  `edit_url` vale 30 dias.
- **Editabilidade:** criar design com imagem (`asset_id`) = imagem única, não editável por camada. A importação
  (`design import`: PPTX, PDF, PSD, AI, Keynote, Office) gera design editável. **A cena exportada como PPTX chega
  editável; PNG chega achatado.** A fidelidade por elemento (rotação, fontes, formas) não está documentada.
- **Autofill:** exige usuário em Pro/Teams/Enterprise e funciona sobre modelos de marca do Canva, não os nossos.
- **Contas:** cada pessoa conecta a própria conta (link de edição exclusivo do usuário). Tokens criptografados na
  tabela `secrets`.
- **Público vs. privado:** integração privada só para equipes Enterprise; para qualquer cliente conectar é preciso
  integração pública, com revisão do Canva.
- **MCP:** existem o Design MCP (`mcp.canva.com`, assistente de IA acessando uma conta Canva) e o Dev MCP (para
  desenvolvedores). O Canva geraria o design com a IA dele, o que tira o nosso diferencial e acrescenta dependência.

## Riscos
Fidelidade da importação no Canva; edição de texto no Konva exige ajuste fino; dois renderizadores (Satori para
artes antigas, Konva para novas) até a Fase 2; dependência do Canva (revisão pública, limites, planos);
crescimento do armazenamento (comprimir e guardar só a exportação final); `crossOrigin` das imagens do Supabase
(senão a exportação falha).

## NÃO verificado (confirmar antes de decidir)
- Planos e autenticação do MCP do Canva (a página de ajuda respondeu 403).
- Requisitos e prazo da revisão de integração pública do Canva (a página oficial respondeu 404).
- Fidelidade por elemento da importação de PPTX no Canva.

## Próximo passo recomendado: prova de conceito (antes de construir)
1. Uma cena Konva com texto e imagem exportada em PNG: valida o `crossOrigin` do Supabase e o carregamento das
   fontes locais.
2. Um PPTX gerado pela mesma cena e importado no Canva: mostra o que chega editável.

Depois: esquema da cena + migration (`scene`, `art_templates`) → exportação → modelos com variáveis → IA que
preenche → editor.

## Resultado da prova de conceito (2026-10-02) — parte 1 validada, custo R$ 0
Página temporária (removida) com `konva@10.7` + `react-konva@19.2.7` (ambas MIT; a 19.2.7 é a última 19.2.x):
- **Imagem do Supabase Storage + `toDataURL`: funciona.** O endpoint público do Storage responde
  `access-control-allow-origin: *`; basta `img.crossOrigin = "anonymous"` antes de definir o `src`. Canvas não contaminado, PNG gerado.
- **Fontes locais (`/fonts/fonts.css`): funcionam**, com um cuidado obrigatório: o canvas não dispara o carregamento da fonte.
  Chamar `document.fonts.load("700 80px Playfair Display")` (uma por fonte/peso usado) e só desenhar depois.
- **PPTX com `pptxgenjs` (já na base)**: gerado com a mesma cena (fundo, faixa, 3 textos em fontes do kit, logo).
  Parte 2 (importar no Canva e ver o que fica editável) depende de teste manual na conta Canva (importar PPTX é grátis).
- Nenhum pacote entrou no `package.json` (conferido em 19/10/2026: continua assim, porque a construção seguiu sem Konva; ver o aviso no
  topo). O plano original era `npm i konva react-konva@19.2.7`.
