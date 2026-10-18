# F48: licença e condições da Evolution API (gateway do WhatsApp não oficial)

Status: **e-mail ENVIADO pelo dono em 17/10/2026 (de dev@naya.ia.br), sem resposta até agora.** O texto enviado é a versão revisada (Partes A e B, 6 perguntas); as seções 3 e 4 abaixo são o rascunho inicial (4 perguntas), mantido só como histórico. Fatos conferidos nas fontes oficiais em 17/10/2026 (somente leitura). Este arquivo prepara o e-mail e o texto do aviso; não altera código, tela nem produção. Não é parecer jurídico.

## 1. O que as fontes oficiais confirmam (17/10/2026)

Fontes oficiais (confirmadas pelos links do próprio repositório):
- Repositório: https://github.com/evolution-foundation/evolution-api (o endereço antigo `EvolutionAPI/evolution-api` responde com o mesmo repositório).
- Docker Hub: https://hub.docker.com/r/evoapicloud/evolution-api (indicado no README e no compose oficiais).
- Documentação: https://docs.evolutionfoundation.com.br/licensing (citada nas notas de release da 2.4).

| Ponto | O que a fonte diz | Conclusão |
|---|---|---|
| Licença da 2.3.7 (a versão que a Naya usa) | `LICENSE` da tag `2.3.7`: Apache 2.0 com condições adicionais: (a) logo e copyright dos componentes de frontend; (b) aviso claro, dentro do sistema, de que a Evolution é usada. Original (item 1.b): "display a clear notification within the system that Evolution API is being utilized. This notification should be visible to system administrators and accessible from the system's documentation or settings page." | Confirmado |
| `LICENSE` da `main`/`2.4.0-rc2` versus o da `2.3.7` | Os dois são arquivos diferentes (a `main` e a `2.4.0-rc2` têm o mesmo arquivo). Diferenças observadas: (i) endereço de contato (`suporte@evofoundation.com.br` na `main`/`2.4.0-rc2`; `contato@evolution-api.com` na `2.3.7`); (ii) a `2.3.7` traz uma seção 2 sobre contribuidores e "© 2025 Evolution API", que não aparecem na `main`; (iii) a `main` tem o `TRADEMARKS.md` (política de marcas, versão de 06/05/2026) e o README fala em "brand-protection conditions". As condições (a) e (b) têm o mesmo sentido nos trechos lidos | A análise das condições aplicáveis à instalação atual da Naya se baseia no `LICENSE` da **2.3.7**. Não se conclui que os textos sejam juridicamente equivalentes nem que a 2.4.0 final será igual à candidata |
| Condição do logo | Original (item 1.a do `LICENSE` da 2.3.7): "This restriction is inapplicable to uses of Evolution API that do not involve its frontend components." | Confirmado pelo texto. Resta saber se o manager da 2.4 conta como frontend |
| Uso comercial | Original (item 1 do `LICENSE` da 2.3.7): "Evolution API may be utilized commercially, including as a backend service for other applications…". Se as condições (a) e (b) não forem cumpridas, o texto prevê que pode ser necessária licença comercial ("as determined by the producer", item 1.b) | Confirmado; a decisão final é do titular |
| Cláusula contra ambiente multiempresa | Procurei "tenant" no `LICENSE` das tags 1.8.2, 2.0.0, 2.1.0, 2.2.0, 2.2.3, 2.3.0, 2.3.4, 2.3.6, 2.3.7 e 2.4.0-rc2: **nenhuma ocorrência** | A cláusula **não foi encontrada** nas versões oficiais consultadas. Não foi possível localizar a origem da cláusula mencionada anteriormente. O texto também não trata de SaaS multiempresa: a confirmação do titular continua necessária |
| Versão 2.4 e ativação | Notas da `2.4.0-rc1`: toda instância "must be activated against the Evolution Foundation licensing server before serving API traffic"; sem ativação, as chamadas recebem `503 LICENSE_REQUIRED`. A página de licenciamento confirma que a exigência vale a partir da 2.4.0 e que instalações sem ativação obrigatória continuam funcionando | Confirmado |
| Preço da ativação | Página oficial: o nível `community` é "100% gratuita", sem limite de instâncias nem de mensagens e "Sem cobrança em nenhum momento" (texto da página). Cloud, suporte profissional e serviços gerenciados são ofertas pagas à parte | **Corrigido:** a ativação é gratuita, segundo a página oficial |
| Servidor de licenciamento | Notas da `rc1`: checagem periódica (a cada 30 min) e desativação ao desligar; página oficial: envia versão, contadores agregados, nomes de recursos ativos e IP do servidor. A `rc2` traz ativação automática no boot com `EVOLUTION_OPERATOR_EMAIL` (com fallback não fatal para o registro manual) | Dependência confirmada. **Não encontrei** o que acontece se o servidor ficar fora do ar |
| Versão estável e suporte | A 2.3.7 (05/12/2025) é a última versão **estável**; a 2.4 só existe como `rc1` e `rc2`, marcadas como pré-lançamento (notas da `2.4.0-rc2`: "do not deploy to production without further testing"). `SECURITY.md`: "Security updates are provided for the latest released version. Older versions may receive critical security fixes at our discretion" | Não dá para afirmar que a 2.3.7 perdeu suporte. Quando a 2.4.0 sair, a 2.3.7 passa a depender de correções críticas apenas a critério da Fundação (paráfrase do `SECURITY.md`) |
| Tags do Docker Hub | Existem `v2.3.7` (digest começa com `sha256:1bd8afc4a6cf`), `2.4.0-rc1`, `2.4.0-rc2` e `latest` | A existência de uma tag não comprova suporte |

Limites: o digest que a Naya fixou não foi encontrado nos documentos do repositório, então não foi comparado com o oficial. A página inicial `evolutionfoundation.com.br` carregou só uma página de marketing, sem contato.

Contato oficial para licença: **suporte@evofoundation.com.br** (README, `SECURITY.md` e `LICENSE` da `main`/2.4.0-rc2). O `LICENSE` da própria 2.3.7 traz outro endereço, `contato@evolution-api.com`: o dono decide se escreve para o primeiro e cita o segundo, ou se pergunta qual vale para quem usa a 2.3.7.

Hoje o sistema **não mostra nenhum aviso** de que a Evolution é usada (conferido no código: as menções a "Evolution" em `src/` são só comentários e nomes internos).

## 2. Por que perguntar antes de ter cliente externo

- A Naya atende várias empresas no mesmo sistema. O texto da licença não proíbe isso, mas também não o menciona; convém ter a confirmação escrita do titular.
- A 2.4 exigirá ativação no servidor da Fundação e checagens periódicas. É preciso saber o efeito de uma indisponibilidade do servidor sobre o atendimento dos clientes.
- O aviso na tela é condição da licença: convém cumprir antes de qualquer cliente real.

Não bloqueia o ensaio local com a empresa de teste.

## 3. Rascunho do e-mail (português)

**Para:** suporte@evofoundation.com.br (canal de licenciamento indicado no README do repositório oficial; o dono confirma antes de enviar)
**Assunto:** Licença da Evolution API em ambiente multiempresa (SaaS) e condições da versão 2.4

Olá, equipe da Evolution Foundation,

Somos a Naya.ia, uma plataforma de atendimento por IA para pequenos negócios de serviço, no Brasil. Estamos avaliando a Evolution API (conexão com o WhatsApp por QR Code) como opção escolhida pelo cliente, com número dedicado e aceite registrado dos riscos. Hoje a usamos só em ensaio, na versão 2.3.7, apenas pela API (sem o painel manager). Já lemos o `LICENSE` e a página de licenciamento. Precisamos de confirmação por escrito de quatro pontos:

1. **Multiempresa:** o `LICENSE` permite uso comercial como serviço de backend, mas não menciona operar uma única instalação para **várias empresas independentes** (cada uma com sua instância e número), dentro de um serviço que a Naya opera e cobra. Isso é permitido nas condições atuais? Há alguma exigência de licença comercial?
2. **Aviso de uso:** para cumprir a condição de exibir dentro do sistema que a Evolution é usada, basta um texto visível aos administradores na tela de conexão do WhatsApp e na página "Sobre/Configurações"? Existe texto ou logo padrão?
3. **Versão 2.4 e servidor de licenciamento:** o que acontece com as instâncias já ativadas se o servidor de licenciamento ficar indisponível? Existe modo offline ou período de tolerância? Para uso só pela API, sem o manager, qual é o caminho de ativação recomendado para um serviço multiempresa?
4. **Suporte da 2.3.7:** quando a 2.4.0 for lançada, por quanto tempo a 2.3.7 receberá correções críticas de segurança? Há data prevista?

Podemos enviar mais detalhes do nosso uso, se necessário. Agradecemos desde já.

(nome e cargo do dono) · Naya.ia · (contato)

## 4. Rascunho do e-mail (inglês, caso prefiram)

To: suporte@evofoundation.com.br (licensing contact listed in the official repository README; the owner confirms before sending)
Subject: Evolution API license for a multi-company (SaaS) deployment and v2.4 terms

Hello Evolution Foundation team,

We are Naya.ia, an AI customer-service platform for small service businesses in Brazil. We are evaluating Evolution API (QR-code WhatsApp connection) as a customer-chosen option, with a dedicated phone number and a recorded acknowledgement of the risks. So far we use v2.3.7 only in testing, through the API only (not the manager UI). We have read the `LICENSE` and the licensing page. We need written confirmation of four points:

1. **Multi-company:** the `LICENSE` allows commercial use as a backend service, but it does not mention running a single installation for **several independent companies** (one instance and number each), inside a service that we operate and charge for. Is this allowed under the current terms? Is a commercial license required?
2. **Usage notice:** to meet the condition of showing inside the system that Evolution is used, is a text visible to administrators on the WhatsApp connection screen and on an "About/Settings" page enough? Is there a standard text or logo?
3. **v2.4 and the licensing server:** what happens to already-activated instances if the licensing server is unavailable? Is there an offline mode or grace period? For API-only use without the manager, what is the recommended activation path for a multi-company service?
4. **v2.3.7 support:** once 2.4.0 is released, for how long will 2.3.7 receive critical security fixes? Is there a planned date?

Thank you.

## 5. Proposta de aviso dentro do sistema (NÃO implementado)

O `LICENSE` pede um aviso claro, visível aos administradores e acessível pela documentação ou pela página de configurações. Texto curto, para a tela de conexão do WhatsApp não oficial e a página "Sobre":

> "A conexão do WhatsApp por QR Code usa a Evolution API (evolution-api.com), um software de terceiros. Evolution API é marca de seus respectivos titulares."

Ajustar o texto e a posição conforme a resposta da Fundação (pergunta 2) e a política de marcas do repositório (`TRADEMARKS.md`). Mudança de tela é outra PR, com autorização do dono.

## 6. Pendências antes ou depois do envio

- Quando a 2.4.0 final sair (hoje só há `rc1` e `rc2`), reconferir o `LICENSE`, a página de licenciamento e as notas de release.
- Comparar o digest da imagem fixada pela Naya com o digest oficial da `v2.3.7` no Docker Hub.
- Comparar WAHA, WPPConnect, camada própria sobre Baileys e nuvem paga (item final da F48), antes de qualquer cliente externo.

## 7. Antes de enviar

- O dono revisa e ajusta os dados da empresa e o endereço de destino.
- Registrar a data de envio e guardar a resposta por escrito (e-mail) em local seguro, fora do repositório se tiver dados pessoais.
- Atualizar a linha da F48 em `docs/FALTA.md` com a data do envio e o resumo da resposta. (Data do envio já registrada: 17/10/2026; falta registrar a resposta.)
