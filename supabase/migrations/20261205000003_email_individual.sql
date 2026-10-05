-- E-mail Marketing individual e envio de teste: um e-mail para UM contato, sem criar máquina nem campanha. Usa o mesmo envio, remetente,
-- template, descadastro e modo teste do E-mail Marketing; só o registro é à parte, porque automation_runs exige uma
-- máquina (automation_id) e este envio não pertence a nenhuma. "request_id" nasce na tela e barra o duplo clique.
-- kind = 'teste' é o "Enviar teste" de um template para um endereço digitado: NÃO tem contato (contact_id nulo), então
-- nunca entra no histórico nem na frequência de marketing de ninguém e não conta no teto diário de marketing.
create table public.email_individual_sends (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null default 'individual' check (kind in ('individual', 'teste')),
  contact_id uuid,
  request_id uuid not null,
  to_email text not null,
  template_id uuid,
  subject text not null,
  status text not null default 'enviando' check (status in ('enviando', 'enviado', 'falhou')),
  error text,
  provider_id text,
  sent_by_user uuid,
  sent_by_name text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  check ((kind = 'individual') = (contact_id is not null)),
  unique (client_id, request_id),
  foreign key (client_id, contact_id) references public.contacts (client_id, id) on delete cascade,
  foreign key (client_id, template_id) references public.email_templates (client_id, id)
);
create index email_individual_sends_idx on public.email_individual_sends (client_id, contact_id, created_at desc);

alter table public.email_individual_sends enable row level security;
create policy "ver" on public.email_individual_sends for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))));
-- Sem policy de escrita: só o servidor (depois de conferir a permissão) registra o envio.

select public.add_tenant_keys();
