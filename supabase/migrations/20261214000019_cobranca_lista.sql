-- Disparo para inadimplentes, parte 2a (docs/DESENHO_DISPARO_COBRANCA.md, decisões C1 a C10 aprovadas em 26/10/2026): os avisos de cobrança do sistema do cliente viram uma LISTA
-- que o dono revisa. Esta parte NÃO envia mensagem nenhuma (o envio, com aprovação, é a parte 2b). Muda:
--   integration_events: aceita o tipo novo 'cobranca.paga' (o sistema avisa que a cobrança foi paga: o contato sai da lista);
--   integration_message_texts: o texto da cobrança escrito pela empresa (um por tipo de aviso), com {nome}, {valor}, {vencimento}, {plano}, {link};
--   dispatch_lists: a lista em aberto da empresa (uma por tipo). As outras situações (aprovada, enviando, concluida, parada) só serão usadas na 2b;
--   dispatch_items: um contato por lista, com o aviso mais recente, as variáveis e a situação (incluido, removido pelo dono, cancelado por pagamento);
--   cobranca_aplicar_aviso(evento): coloca o aviso registrado na lista, de forma atômica. SECURITY INVOKER, executada SÓ pelo servidor (service_role).
-- Quem lê: equipe Naya e quem tem a permissão campanhas. Quem escreve: SÓ o servidor. O app confere que quem muda o texto ou tira alguém da lista é o dono (C7).
-- Quem fica de fora por pedir para sair, por estar em atendimento ou por cobrança recente NÃO é gravado: é calculado na hora (na tela e, na 2b, no envio), porque muda com o tempo.
-- Rollback: supabase/rollbacks/20261214000019_cobranca_lista.down.sql

alter table public.integration_events drop constraint integration_events_event_type_check;
alter table public.integration_events add constraint integration_events_event_type_check
  check (event_type in ('cobranca.falhou', 'cobranca.paga', 'checkout.abandonado', 'aviso.personalizado'));

create table public.integration_message_texts (
  client_id uuid not null references public.clients (id) on delete cascade,
  event_type text not null check (event_type in ('cobranca.falhou')),
  body text not null check (char_length(btrim(body)) between 20 and 1000),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (client_id, event_type)
);

create table public.dispatch_lists (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  kind text not null check (kind in ('cobranca')),
  status text not null default 'aberta' check (status in ('aberta', 'aprovada', 'enviando', 'concluida', 'parada')),
  created_at timestamptz not null default now()
);
-- Uma lista em aberto por empresa e tipo: os avisos novos entram sempre nela.
create unique index dispatch_lists_aberta_idx on public.dispatch_lists (client_id, kind) where status = 'aberta';

create table public.dispatch_items (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  list_id uuid not null references public.dispatch_lists (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  event_id uuid references public.integration_events (id) on delete set null,
  events_count int not null default 1 check (events_count >= 1),
  vars jsonb not null default '{}' check (jsonb_typeof(vars) = 'object' and octet_length(vars::text) <= 4000),
  status text not null default 'incluido' check (status in ('incluido', 'removido_pelo_dono', 'cancelado')),
  reason text check (reason is null or char_length(reason) <= 300),
  sent_at timestamptz, -- preenchido só na 2b; serve para o intervalo de 7 dias entre cobranças (C6)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (list_id, contact_id)
);
create index dispatch_items_client_idx on public.dispatch_items (client_id, updated_at desc);
create index dispatch_items_contact_idx on public.dispatch_items (contact_id, sent_at desc);

alter table public.integration_message_texts enable row level security;
alter table public.dispatch_lists enable row level security;
alter table public.dispatch_items enable row level security;

create policy "ver" on public.integration_message_texts for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('campanhas'))));
create policy "ver" on public.dispatch_lists for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('campanhas'))));
create policy "ver" on public.dispatch_items for select to authenticated
  using ((select is_staff()) or client_id = any (array(select perm_clients('campanhas'))));

-- Coloca um aviso já registrado na lista em aberto da empresa. Ignora aviso de teste, sem contato e de outros tipos.
--   cobranca.falhou: inclui o contato (ou atualiza: aviso mais recente, contagem, variáveis). Quem o dono tirou continua fora; quem tinha pago volta para a lista.
--   cobranca.paga: cancela o contato na lista em aberto (se estiver lá), com o motivo.
-- As variáveis vêm do próprio aviso (dados do sistema do cliente + o nome do contato no aviso); nada é calculado pela Naya.
create or replace function public.cobranca_aplicar_aviso(p_event uuid)
returns text language plpgsql security invoker set search_path = public as $$
declare
  e record;
  l uuid;
  v jsonb;
begin
  select id, client_id, event_type, is_test, contact_id, payload into e from integration_events where id = p_event;
  if not found or e.is_test or e.contact_id is null or e.event_type not in ('cobranca.falhou', 'cobranca.paga') then
    return 'ignorado';
  end if;
  insert into dispatch_lists (client_id, kind) values (e.client_id, 'cobranca') on conflict (client_id, kind) where status = 'aberta' do nothing;
  select id into l from dispatch_lists where client_id = e.client_id and kind = 'cobranca' and status = 'aberta';

  if e.event_type = 'cobranca.paga' then
    update dispatch_items set status = 'cancelado', reason = 'pago, segundo o sistema do negócio', event_id = e.id, updated_at = now()
      where list_id = l and contact_id = e.contact_id and status <> 'cancelado';
    return case when found then 'cancelado' else 'sem_item' end;
  end if;

  v := coalesce(e.payload -> 'dados', '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('nome', e.payload #>> '{contato,nome}'));
  insert into dispatch_items (client_id, list_id, contact_id, event_id, vars) values (e.client_id, l, e.contact_id, e.id, v)
  on conflict (list_id, contact_id) do update set
    event_id = excluded.event_id,
    vars = excluded.vars,
    events_count = dispatch_items.events_count + 1,
    status = case when dispatch_items.status = 'removido_pelo_dono' then 'removido_pelo_dono' else 'incluido' end,
    reason = case when dispatch_items.status = 'removido_pelo_dono' then dispatch_items.reason else null end,
    updated_at = now();
  return 'incluido';
end $$;
revoke execute on function public.cobranca_aplicar_aviso(uuid) from public, anon, authenticated;
grant execute on function public.cobranca_aplicar_aviso(uuid) to service_role;

-- Convenção do projeto: toda ligação entre tabelas da empresa também confere o client_id (item só aponta para lista, contato e aviso da MESMA empresa).
select public.add_tenant_keys();
