-- Onboarding Inteligente, F1 (docs/DESENHO_ONBOARDING_INTELIGENTE.md, seção 12): a sessão de onboarding de uma empresa. Guarda, em um só lugar, as respostas do
-- questionário (com autor, data e sob qual autorização), a proposta da IA, o que foi aplicado ao Cérebro (aprovador, aplicador, conteúdo aprovado e aplicado, data e
-- resultado), a versão do aviso de privacidade lida e as autorizações do dono (gerente e equipe Naya só preenchem ou aplicam com autorização do dono registrada).
--
-- Por que uma tabela nova e não brain_items: um rascunho como item não aprovado não comporta origem por campo, autoria, autorização, versão do aviso nem a lista do
-- que foi aplicado (para desfazer). Nenhuma tabela de negócio muda de formato; nada de maturidade (D4).
--
-- Quem lê: a equipe Naya e quem tem a permissão cerebro (o dono entra por ser dono). Policy no formato barato do projeto (uma vez por consulta, não por linha).
-- Quem escreve: SÓ o servidor (service_role), depois de conferir no código quem é o dono e quais autorizações valem. NÃO há policy de INSERT, UPDATE nem DELETE para
-- authenticated, de propósito: com uma policy por permissão, qualquer pessoa com cerebro poderia gravar direto pela API e se auto-autorizar (campo authorizations),
-- o que é exatamente o que a regra do dono impede. Teste: tests/integration/onboarding-sessoes.test.ts.
--
-- Sem dados pessoais de terceiros por desenho (a tela orienta a evitá-los); sem retenção definida ainda (pendência T4 do desenho): nenhum prazo é prometido aqui.
-- O custo de IA fica em cost_micros; o texto das respostas nunca vai para log.
--
-- Rollback (testado em tests/integration/onboarding-sessoes.test.ts): supabase/rollbacks/20261214000015_onboarding_sessoes.down.sql

create table public.onboarding_sessions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  template_key text not null check (template_key ~ '^[a-z][a-z0-9_]*$'),
  status text not null default 'rascunho' check (status in ('rascunho', 'respondido', 'proposto', 'revisado', 'aplicado', 'descartado')),
  answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and octet_length(answers::text) <= 500000),
  proposal jsonb check (proposal is null or (jsonb_typeof(proposal) = 'object' and octet_length(proposal::text) <= 500000)),
  applied jsonb check (applied is null or (jsonb_typeof(applied) = 'object' and octet_length(applied::text) <= 500000)),
  authorizations jsonb not null default '[]'::jsonb check (jsonb_typeof(authorizations) = 'array' and octet_length(authorizations::text) <= 100000),
  privacy_notice_version text,
  privacy_notice_ack_by uuid references auth.users (id) on delete set null,
  privacy_notice_ack_at timestamptz,
  ai_provider text,
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  applied_at timestamptz,
  -- A proposta existe a partir de "proposto"; "aplicado" exige o registro do que foi aplicado e quando.
  constraint onboarding_proposta_existe check (status in ('rascunho', 'respondido', 'descartado') or proposal is not null),
  constraint onboarding_aplicado_registrado check (status <> 'aplicado' or (applied is not null and applied_at is not null)),
  -- Ler o aviso sem saber qual versão não serve de registro.
  constraint onboarding_aviso_com_versao check (privacy_notice_ack_at is null or privacy_notice_version is not null)
);

-- Uma sessão em andamento por empresa e modelo; as encerradas (aplicado ou descartado) ficam como histórico e não impedem uma nova.
create unique index onboarding_sessions_aberta_idx on public.onboarding_sessions (client_id, template_key)
  where status in ('rascunho', 'respondido', 'proposto', 'revisado');
create index onboarding_sessions_client_idx on public.onboarding_sessions (client_id, created_at desc);

alter table public.onboarding_sessions enable row level security;

create policy "ver" on public.onboarding_sessions for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('cerebro'))));
