# Naya Connect — arquitetura de integrações

> Rascunho de arquitetura. Nada disto foi implementado ainda — é a base para decidir antes de começar a construir. Segue o mesmo espírito do `PLANO_BOT.md`: aprovar antes de codar.

## Diretriz central

**Naya Connect não é "integração com o EVO".** É uma plataforma de integração agnóstica de fornecedor e de segmento. O EVO é só o **Provider #1**, escolhido para validar a arquitetura — não para defini-la. Se um dia adicionarmos F360, RD Station, Google Calendar, Salesforce, HubSpot, um gateway de pagamento, um ERP de clínica, de escola ou de imobiliária, isso não pode exigir mexer no núcleo da Naya (o "Core"). Só um adapter novo.

Dois testes de qualidade que a arquitetura abaixo precisa passar (retomo cada um no fim do documento, com exemplos concretos):

1. Um provider novo, de outro segmento, com outro modelo de dados — dá para plugar sem mexer no Core?
2. Com 50, 100, 500 providers, o código continua organizado?

## O que já existe no Naya e serve de base

Antes de desenhar algo novo, vale registrar que o esquema do Naya **já antecipa boa parte disto**, só que hoje fechado demais:

- **`integrations`** (`client_id`, `kind` — hoje travado em `'google_calendar' | 'evo' | 'outro'` —, `config jsonb`, `status`). É literalmente a tabela de "providers conectados", só falta abrir o `kind` e acrescentar o conceito de *capabilities*.
- **`secrets`** já tem `owner_kind` incluindo `'integration'` (junto com `'channel'` e `'ai'`) — ou seja, já dá para guardar a credencial de qualquer provider, criptografada (AES-256-GCM, `NAYA_SECRET`), sem mudar nada em `lib/secrets.ts`.
- **`lib/ai.ts`** já resolve exatamente o mesmo problema para IA: um `Record<AiProvider, (apiKey, model) => LanguageModel>` (`MODELS`), uma interface única (`chat()`) que o resto do sistema chama sem saber se é Claude, ChatGPT ou Gemini, e plano B automático por provider. **Naya Connect deve seguir o mesmo molde** — é o precedente mais próximo já validado no próprio código.
- **`automations` / `automation_runs`** (schema pronto, mas sem nenhum worker rodando ainda — ver decisão salva em memória sobre encerramento de conversa/NPS) é o candidato natural para agendar sincronizações periódicas (poll) quando um provider não tiver webhook.

Ou seja: a base não é greenfield. É evoluir `integrations` para o registro de providers do Naya Connect, e reaproveitar `secrets` e o padrão de dispatch por tabela que `lib/ai.ts` já prova que funciona neste projeto.

## Domínio central (Naya Core)

O Core só conhece conceitos de negócio da própria Naya. Nunca `EvoMember`, `EvoContract` etc. — isso é problema do adapter.

| Conceito Core | Já existe hoje | Onde |
|---|---|---|
| Customer / Prospect | Sim (unificado) | `contacts` (`source`, `pipeline_stage`, `tags` já cobrem o espectro lead→cliente) |
| Appointment | Sim | `appointments` |
| Service | Sim | `offerings` |
| Employee | Sim | `professionals` |
| Payment | Parcial | `sales` (venda avulsa; falta o conceito de cobrança recorrente) |
| Conversation | Sim | `conversations` |
| Campaign | Parcial | `ads` (atribuição de anúncio; não é uma "campanha" completa de CRM) |
| Location | Não | Hoje `clients` é 1 empresa = 1 "local"; multiunidades é Fase 3 do plano principal, ainda não modelado |
| **Contract** | **Não** | Novo — necessário já para o EVO (plano/mensalidade de academia), não é capricho de arquitetura |
| **Cart / Order** | **Não** | Novo — só importa para providers de e-commerce; não construir agora, só deixar o desenho abrir espaço |
| **Workflow** | Não (como conceito de 1ª classe) | Hoje é `automations`/`automation_runs`, sem tela nem execução |

Decisão: **não recriar o que já existe.** `Customer` = `contacts`, `Appointment` = `appointments`, `Service` = `offerings`, `Employee` = `professionals`. O adapter traduz para essas tabelas — ele não ganha tabelas paralelas próprias para os mesmos conceitos. Só ganham tabela nova os conceitos que a Naya ainda não tinha (`Contract` é o único que entra já pensando no EVO; `Cart`/`Order` ficam desenhados mas não construídos até haver um provider de e-commerce de verdade).

## Capabilities, não uma interface gigante

Nenhum provider precisa (nem consegue) implementar tudo. Um sistema de e-commerce não tem agenda; um sistema de agenda pura não tem carrinho. Em vez de uma interface `Provider` com 40 métodos obrigatórios, cada capability é um contrato pequeno e independente:

```ts
// naya-connect/capabilities.ts — cada uma é opcional; o provider declara só o que tem.
interface CustomerSync    { pullCustomers(since?: Date): AsyncIterable<ExternalCustomer>; pushCustomer(c: Customer): Promise<ExternalRef>; }
interface AppointmentSync { pullAppointments(since?: Date): AsyncIterable<ExternalAppointment>; pushAppointment(a: Appointment): Promise<ExternalRef>; }
interface ContractSync    { pullContracts(since?: Date): AsyncIterable<ExternalContract>; }
interface PaymentSync     { pullPayments(since?: Date): AsyncIterable<ExternalPayment>; }
interface CartOrderSync   { pullOrders(since?: Date): AsyncIterable<ExternalOrder>; }
interface CampaignSync    { pullCampaigns(since?: Date): AsyncIterable<ExternalCampaign>; }
// ... uma por conceito Core. Todas independentes — nenhuma herda de uma interface mãe gigante.
```

Um `Provider` é só: metadados (`kind`, `label`, `authKind`) + um objeto com as capabilities que ele implementa. O Core (ou o worker de sync) sempre pergunta *"esse provider tem `AppointmentSync`?"* antes de chamar — nunca assume.

```ts
type Provider = {
  kind: string;                 // "evo" | "f360" | "rdstation" | "google_calendar" | ...
  label: string;
  authKind: "api_key" | "oauth2" | "basic";
  capabilities: Partial<{
    customer: CustomerSync; appointment: AppointmentSync; contract: ContractSync;
    payment: PaymentSync; cartOrder: CartOrderSync; campaign: CampaignSync;
  }>;
};
```

Isso responde diretamente ao princípio "Domínio ≠ Provider": o EVO entra com `customer + appointment + contract + payment`; um CRM de imobiliária entraria com `customer(→Lead) + campaign`, sem `appointment` nem `contract` — e o Core não quebra, porque nunca exigiu isso.

## Registro de providers e adapters

```
integrations (evoluída)
  id, client_id, kind, label, config jsonb, capabilities text[], status, created_at

secrets (sem mudança de schema)
  owner_kind = 'integration', owner_id = integrations.id

PROVIDERS: Record<string, Provider>   // registro central, em código — mesmo molde de MODELS em lib/ai.ts
  evo: evoProvider, f360: f360Provider, rdstation: rdstationProvider, ...
```

Cada provider é **um módulo de código isolado** (`src/lib/connect/providers/evo.ts`, `f360.ts`, ...), que só importa os *tipos* do Core (`Customer`, `Appointment`, ...) e nunca é importado por código que não seja o próprio motor de sync. Adicionar o provider #50 é: criar o arquivo, implementar as capabilities que fizerem sentido, registrar uma linha no `PROVIDERS`. Zero mudança em qualquer arquivo do Core.

## Ligação de entidades (o "de-para" de IDs)

Nenhuma tabela do Core ganha uma coluna `evo_id`. Isso viraria uma coluna por provider por tabela — o oposto de agnóstico. Em vez disso, uma tabela genérica:

```sql
create table public.integration_links (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  integration_id uuid not null references integrations (id) on delete cascade,
  naya_type text not null,      -- 'contact' | 'appointment' | 'offering' | 'contract' | ...
  naya_id uuid not null,
  external_id text not null,
  external_type text,           -- como o provider chama aquilo ("member", "patient"...) — só para depuração
  raw jsonb,                    -- payload original, útil para reprocessar sem bater na API de novo
  last_synced_at timestamptz not null default now(),
  unique (integration_id, naya_type, external_id)
);
```

O adapter do EVO faz `EvoMember → Customer` e grava o link (`naya_type='contact'`); o dia que existir um adapter de clínica, ele faz `Patient → Customer` e grava exatamente na mesma tabela, com `naya_type='contact'` também. O Core nunca vê `Patient` nem `EvoMember`.

## Motor de sincronização (liga com a automação que já foi desenhada)

Duas direções, ambas passando pelas capabilities — nunca código direto do Core chamando a API do EVO:

- **Inbound** (webhook, quando o provider suporta, ou *poll* agendado quando não suporta): payload cru → adapter normaliza para o tipo Core → upsert em `contacts`/`appointments`/etc. + `integration_links`.
- **Outbound** (evento dentro da Naya, ex.: agendamento criado pela Naya) → se o provider tiver a capability correspondente, o motor chama `pushAppointment` do adapter certo.

Isso é o segundo grande consumidor natural do **motor de automação** que ainda precisa ser construído (mesmo scheduler que vai resolver encerramento de conversa por inatividade e disparo de NPS — ver memória do projeto). Não faz sentido construir um scheduler para NPS e outro para sync; é um único motor de execução com horário, e cada "job" (`kind`) decide o que fazer.

Observabilidade:

```sql
create table public.integration_sync_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  integration_id uuid not null references integrations (id) on delete cascade,
  direction text not null check (direction in ('inbound', 'outbound')),
  naya_type text not null, capability text not null,
  status text not null check (status in ('ok', 'erro')),
  error text, duration_ms int, created_at timestamptz not null default now()
);
```

## Segurança

- Credenciais só em `secrets` (já criptografado, já nunca vai para o navegador — nada novo aqui).
- Cada provider declara o *auth kind* (API key simples, OAuth2, basic) e o adapter é quem sabe renovar token, não o Core.
- Escopo mínimo: o adapter só pede ao provider externo as permissões que as capabilities que ele implementa realmente precisam.
- Todo `integration_links.raw` e todo log de sync pertence a `client_id` com RLS igual ao resto do sistema (`has_perm`) — provavelmente uma permissão nova, `integracoes`, separada de `conectores` (ver nota de nomenclatura abaixo).

## Compatibilidade com IA / MCP

A Naya já expõe um servidor MCP (`/api/mcp/[token]`, feature "Naya via MCP") para o dono conversar com a própria Naya de dentro do Claude/ChatGPT. Naya Connect deveria expor as capabilities dos providers conectados **pelas mesmas ferramentas MCP já existentes**, sem o Claude/ChatGPT precisar saber que por trás tem um EVO ou um F360 — ex.: uma ferramenta `list_contracts` que internamente pergunta "qual provider deste cliente tem `ContractSync`?" e chama o adapter certo. O modelo de linguagem nunca vê o nome do provider, só o conceito Core.

## Nomenclatura — evitar colisão

Hoje existe uma tela **"Naya via MCP"** cuja rota é `/c/[slug]/conectores` — ela é sobre a Naya **se conectar a uma IA** (Claude/ChatGPT), o oposto direcional do Naya Connect (a Naya se conectando a **sistemas de negócio**). São conceitos diferentes com nomes parecidos. Recomendo:

- Menu novo: **"Integrações"** (rota `/c/[slug]/integracoes`), permissão nova `integracoes`.
- Manter "Naya via MCP" com o nome atual, sem mexer.

## Segmentos diferentes — onde entra o quê

| Segmento | Cadeia de conceitos | O que é universal (Core) | O que é extensão/opcional |
|---|---|---|---|
| Academia (EVO) | Customer → Contract → Membership → Appointment → Payment | Customer, Appointment, Payment | Contract, Membership |
| Clínica | Customer → Patient → Appointment → Procedure → Payment | Customer, Appointment, Payment | Procedure (= Service com metadata clínico) |
| Escola | Customer → Student → Enrollment → Class → Payment | Customer, Payment | Enrollment, Class (viram Contract + Appointment recorrente?) |
| E-commerce | Customer → Cart → Order → Payment → Delivery | Customer, Payment | Cart, Order, Delivery |
| Imobiliária | Customer → Lead → Property → Visit → Proposal → Contract | Customer, Contract | Property, Visit, Proposal |

Regra prática: quando dois segmentos diferentes "quase" usam o mesmo conceito (Procedure vs. Service, Class vs. Appointment), a resposta não é criar uma tabela nova para cada — é usar o conceito Core existente com uma coluna `metadata jsonb` para o que for específico do segmento, **e só criar tabela nova quando o conceito genuinamente não existir em nenhum segmento já suportado** (foi o critério usado acima para decidir que só `Contract` entra agora, e `Cart`/`Order`/`Property` ficam desenhados mas não construídos).

## Respondendo aos dois testes de qualidade

**Teste 1 — provider novo, outro segmento, outro modelo de dados, sem mexer no Core?**
Sim: um CRM de imobiliária vira um arquivo novo em `providers/`, implementando só `CustomerSync` (Lead→Customer) e talvez `CampaignSync`. Não precisa de `ContractSync` nem `AppointmentSync` — a ausência dessas capabilities já basta para o motor de sync saber que aquele provider não sincroniza agendamento. Nenhuma linha do Core muda; só `integration_links` grava `naya_type='contact'` de novo, como qualquer outro provider.

**Teste 2 — com 50/100/500 providers, o código continua organizado?**
Sim, porque cada provider é um arquivo isolado (nunca importado fora do motor de sync), o registro é uma tabela de dispatch (`PROVIDERS`), e a superfície que cresce com N providers é só esse registro — o mesmo padrão que `lib/ai.ts` já sustenta hoje com 3 provedores de IA e não precisaria de reescrita para sustentar 30.

## EVO como Provider #1 — o que ele realmente precisa

Sem entrar em código ainda, o que sabemos que o adapter do EVO vai ter que resolver (para confirmar/corrigir antes de começar):
- `CustomerSync`: `EVO Member → Customer` (`contacts`).
- `AppointmentSync`: agenda de aulas/avaliações do EVO → `appointments`.
- `ContractSync` (tabela nova): plano/mensalidade do aluno.
- `PaymentSync`: cobranças/mensalidades pagas → algo equivalente a `sales`, mas recorrente (a decidir: estender `sales` com `contract_id` opcional, ou nova tabela `payments` ligada a `contracts`).
- Auth: o EVO usa API key por unidade (a confirmar o modelo exato de autenticação antes de desenhar o `authKind`).

## O que este documento NÃO decide ainda (propositalmente)

- Se `Payment` vira uma tabela nova (`payments`) separada de `sales`, ou se `sales` ganha as colunas que faltam para representar cobrança recorrente. Precisa olhar de novo para os relatórios que já leem `sales` antes de decidir.
- Onde mora `Workflow` como conceito de 1ª classe (hoje é só schema morto em `automations`).
- Se o motor de sync roda dentro do Next.js (rota + `after()`, como o resto do sistema) ou como um processo à parte — decisão de infraestrutura, não de domínio.
- Nome definitivo da permissão/tela ("Integrações" é sugestão, não decisão fechada).

## Próximo passo sugerido

Não implementar ainda. Se aprovado, a ordem natural seria: (1) migration abrindo `integrations`/`integration_links`/`integration_sync_logs` e a tabela `contracts`; (2) o motor de sync genérico (sem nenhum provider ainda, só o mecanismo de agendar/rodar/logar); (3) o adapter do EVO como primeira implementação real, exercitando as capabilities `customer`+`appointment`+`contract`+`payment`; (4) só então a tela "Integrações" no painel.
