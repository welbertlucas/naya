-- Desempenho: índices que faltavam para as consultas por contato e por período.
--
-- Medido em produção (empresa de exemplo, 41 contatos): o Radar levava ~9 s (aba Listas) e ~4,4 s (Kanban)
-- porque a view contact_crm faz subconsultas POR CONTATO em nps_responses, appointments, sales, conversations e
-- contact_identities, e nenhuma dessas tabelas tinha índice por contact_id (varredura completa a cada contato,
-- ainda com a RLS chamando has_perm/can_access linha a linha). Listar 100 contatos levava ~1 s.
-- nps_responses também não tinha índice por (client_id, created_at), usado pela Visão geral e pelo nps_report.
--
-- Só índices: não muda dado, função nem regra de acesso. Tabelas pequenas, então CREATE INDEX comum (rápido);
-- "concurrently" não roda dentro da transação da migração.

-- Subconsultas da view contact_crm (uma por contato):
create index if not exists nps_responses_contact_idx on public.nps_responses (contact_id, created_at desc);
create index if not exists appointments_contact_idx on public.appointments (contact_id, starts_at) include (status);
create index if not exists sales_contact_idx on public.sales (contact_id) include (amount, sold_at);
create index if not exists conversations_contact_idx on public.conversations (contact_id, status);
create index if not exists contact_identities_contact_idx on public.contact_identities (contact_id, created_at);

-- Visão geral do NPS, nps_report e listas por período:
create index if not exists nps_responses_client_created_idx on public.nps_responses (client_id, created_at desc);

analyze public.nps_responses;
analyze public.appointments;
analyze public.sales;
analyze public.conversations;
analyze public.contact_identities;
