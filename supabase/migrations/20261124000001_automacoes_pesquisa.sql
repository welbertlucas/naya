-- Automação "Pesquisa de satisfação (NPS)": qual pesquisa enviar.
-- survey_id vazio = "NPS Padrão" (o NPS tradicional, como sempre foi). Preenchido = uma pesquisa personalizada ativa
-- da mesma empresa; o motor cria um convite individual por cliente (survey_invites), nunca um link único.
-- Sem tabela nova de pesquisa. Se a pesquisa for apagada, a coluna volta a vazio e a automação volta ao NPS Padrão.
alter table public.automations add column survey_id uuid references public.surveys (id) on delete set null;
alter table public.automations add constraint automations_survey_so_no_nps check (survey_id is null or kind = 'nps');
-- Chave composta (client_id, survey_id): impede apontar para a pesquisa de OUTRA empresa (mesmo padrão do resto).
select public.add_tenant_keys();

-- Quadro de automações: contagem por situação dos envios (sem trazer linha por linha para a tela).
create index if not exists automation_runs_client_created_idx on public.automation_runs (client_id, created_at desc);
create or replace function public.automation_stats(target uuid, since timestamptz)
returns table (automation_id uuid, status text, n bigint)
language sql stable set search_path = public as $$
  select r.automation_id, r.status, count(*)
  from automation_runs r
  where r.client_id = target and r.created_at >= since
  group by r.automation_id, r.status
$$;
revoke execute on function public.automation_stats(uuid, timestamptz) from public, anon;
grant execute on function public.automation_stats(uuid, timestamptz) to authenticated, service_role;
