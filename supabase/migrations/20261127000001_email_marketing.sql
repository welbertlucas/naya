-- Fase C.2: infraestrutura de e-mail (remetente por empresa, templates, descadastro) + máquinas de E-mail Marketing.
-- Desenho: docs/FASE_C_MAQUINAS_PERSONALIZADAS.md (seção 5) e docs/FASE_C2_EMAIL_MARKETING.md.
-- Nada aqui muda o comportamento das máquinas de sistema nem das personalizadas de chat (C.1): E-mail Marketing é um
-- kind novo ('email_marketing') que reaproveita automations e automation_runs. "create or replace": nunca se edita
-- uma migration já aplicada.

-- 1) Descadastro de e-mail marketing (separado do "sair" do chat, contacts.opted_out_at) ------------------------
-- Quem se descadastra do e-mail marketing continua recebendo as mensagens operacionais (lembrete, confirmação...).
-- O contrário não vale: quem digitou "sair" no chat (opted_out_at) também não recebe marketing.
alter table public.contacts add column email_opted_out_at timestamptz;

-- 2) Remetente por empresa (nunca por máquina nem por template) -------------------------------------------------
-- O domínio do From precisa estar na lista de domínios verificados no Resend (variável EMAIL_ALLOWED_FROM_DOMAINS,
-- conferida no servidor ao salvar e de novo a cada envio). Nenhum segredo fica no banco.
create table public.client_email_settings (
  client_id uuid primary key references public.clients (id) on delete cascade,
  from_name text check (from_name is null or length(btrim(from_name)) between 1 and 80),
  from_address text check (from_address is null or (length(from_address) <= 200 and from_address ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')),
  reply_to text check (reply_to is null or (length(reply_to) <= 200 and reply_to ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')),
  updated_by_name text,
  updated_at timestamptz not null default now()
);
alter table public.client_email_settings enable row level security;
create policy "ver" on public.client_email_settings for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))));
create policy "alterar" on public.client_email_settings for all
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))))
  with check ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))));

-- 3) Templates de e-mail ------------------------------------------------------------------------------------------
create table public.email_templates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  subject text not null check (length(btrim(subject)) between 1 and 150),
  body text not null check (length(btrim(body)) between 1 and 5000),
  button_label text check (button_label is null or length(btrim(button_label)) between 1 and 40),
  button_url text check (button_url is null or (length(button_url) <= 500 and button_url ~* '^https://[^\s]+$')),
  active boolean not null default true,
  is_default boolean not null default false,
  archived_at timestamptz,
  created_by_name text,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint email_templates_tenant_key unique (client_id, id),
  check ((button_label is null) = (button_url is null)),
  check (not is_default or (active and archived_at is null)), -- o padrão da Naya nunca é desativado nem arquivado
  check (archived_at is null or not active)
);
create unique index email_templates_nome_idx on public.email_templates (client_id, lower(name)) where archived_at is null;
create unique index email_templates_padrao_idx on public.email_templates (client_id) where is_default;

alter table public.email_templates enable row level security;
create policy "ver" on public.email_templates for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))));
create policy "alterar" on public.email_templates for all
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))))
  with check ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))));
-- Pela sessão: ninguém cria "o padrão", ninguém apaga template (arquiva). Apagar a empresa continua funcionando (cascade).
create policy "sessao nao cria padrao" on public.email_templates as restrictive for insert with check (not is_default);
create policy "sessao nao apaga template" on public.email_templates as restrictive for delete using (false);

create or replace function public.email_templates_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.client_id is distinct from old.client_id or new.is_default is distinct from old.is_default then
    raise exception 'A empresa e o marcador de padrão de um template não podem ser alterados.';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger email_templates_guard before update on public.email_templates
  for each row execute function public.email_templates_guard();
revoke execute on function public.email_templates_guard() from public, anon, authenticated;

-- Template padrão da Naya: nasce com a empresa e é criado para as que já existem. O texto original também está em
-- src/lib/email-marketing-rules.ts (DEFAULT_TEMPLATE), usado por "Restaurar original".
create or replace function public.email_templates_default_for(p_client uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into email_templates (client_id, name, subject, body, is_default, created_by_name)
  values (p_client, 'Padrão da Naya', 'Uma novidade da {empresa} para você',
    E'Olá, {primeiro_nome}!\n\nTemos uma novidade para você aqui na {empresa}.\n\nQualquer dúvida, é só responder este e-mail.',
    true, 'Naya')
  on conflict (client_id) where is_default do nothing;
end $$;
revoke execute on function public.email_templates_default_for(uuid) from public, anon, authenticated;

create or replace function public.clients_default_email_template()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform email_templates_default_for(new.id);
  return new;
end $$;
create trigger clients_default_email_template after insert on public.clients
  for each row execute function public.clients_default_email_template();
revoke execute on function public.clients_default_email_template() from public, anon, authenticated;

do $$ declare c record; begin
  for c in select id from clients loop perform email_templates_default_for(c.id); end loop;
end $$;

-- 4) Máquina de E-mail Marketing (kind novo em automations) ---------------------------------------------------------
alter table public.automations drop constraint automations_kind_check;
alter table public.automations add constraint automations_kind_check
  check (kind in ('lead_sem_agendamento', 'confirmacao', 'lembrete', 'falta', 'falta_deteccao', 'reativacao', 'aniversario', 'nps', 'encerramento', 'personalizada', 'email_marketing'));

alter table public.automations
  add column email_template_id uuid,
  add column audience jsonb,            -- filtros do público (só email_marketing)
  add column schedule jsonb,            -- { mode: 'agora' | 'agendado' | 'recorrente', ... } (só email_marketing)
  add column next_run_at timestamptz,   -- próxima execução (nulo = nenhuma pendente)
  add column last_run_at timestamptz,
  add column min_interval_days int;     -- mesmo contato não recebe a mesma máquina antes disso
alter table public.automations add constraint automations_email_template_fk
  foreign key (client_id, email_template_id) references public.email_templates (client_id, id);

alter table public.automations drop constraint automations_personalizada_check;
alter table public.automations add constraint automations_personalizada_check check (
  (kind = 'personalizada' and not managed
    and trigger_event in ('agendamento_criado', 'compareceu', 'faltou', 'cancelou', 'conversa_encerrada')
    and layer in ('antes', 'durante', 'depois', 'relacionamento', 'integracoes')
    and channels is not null and cardinality(channels) between 1 and 2 and channels <@ array['whatsapp', 'telegram']::text[]
    and email_template_id is null and audience is null and schedule is null)
  or
  (kind = 'email_marketing' and not managed and trigger_event is null and layer is null
    and channels = array['email']::text[]
    and email_template_id is not null and audience is not null and schedule is not null
    and jsonb_typeof(audience) = 'object' and schedule ->> 'mode' in ('agora', 'agendado', 'recorrente')
    and (min_interval_days is null or min_interval_days between 1 and 365))
  or
  (kind not in ('personalizada', 'email_marketing') and trigger_event is null and layer is null and channels is null and archived_at is null
    and email_template_id is null and audience is null and schedule is null and next_run_at is null)
);
create unique index automations_email_marketing_nome_idx on public.automations (client_id, lower(name))
  where kind = 'email_marketing' and archived_at is null;
create index automations_email_marketing_due_idx on public.automations (next_run_at)
  where kind = 'email_marketing' and active and archived_at is null and next_run_at is not null;

-- Regras do banco para E-mail Marketing: até 20 ligadas por empresa; ligar exige template ativo; arquivada nunca fica ligada.
create or replace function public.automations_validate_email_marketing()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
  ligadas int;
begin
  if new.kind <> 'email_marketing' then
    return new;
  end if;
  if new.active and new.archived_at is not null then
    raise exception 'Uma máquina arquivada não pode ficar ligada. Restaure antes.';
  end if;
  select active, archived_at into t from email_templates where id = new.email_template_id and client_id = new.client_id;
  if not found then
    raise exception 'Template de e-mail não encontrado.';
  end if;
  -- Template desativado: não pode ser escolhido nem ligado (novos usos). Máquina já ligada segue; os envios dela pulam.
  if (tg_op = 'INSERT' or new.email_template_id is distinct from old.email_template_id or (new.active and not old.active))
     and (not t.active or t.archived_at is not null) then
    raise exception 'O template escolhido está desativado. Escolha outro ou reative-o.';
  end if;
  if new.active and (tg_op = 'INSERT' or not old.active) then
    perform pg_advisory_xact_lock(hashtext('email_marketing:' || new.client_id::text));
    select count(*) into ligadas from automations
      where client_id = new.client_id and kind = 'email_marketing' and active and archived_at is null and id <> new.id;
    if ligadas >= 20 then
      raise exception 'Limite de 20 máquinas de e-mail ligadas por empresa. Desligue ou arquive uma antes.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger automations_validate_email_marketing before insert or update on public.automations
  for each row execute function public.automations_validate_email_marketing();
revoke execute on function public.automations_validate_email_marketing() from public, anon, authenticated;

-- Pela sessão: nasce desligada, não arquivada, não de sistema, sem execução marcada (quem marca é a tela, ao ligar).
create policy "email marketing nasce desligada" on public.automations as restrictive for insert
  with check (kind <> 'email_marketing' or (not managed and not active and archived_at is null and next_run_at is null));

-- 5) Execuções (histórico por rodada) e envio por e-mail em automation_runs ---------------------------------------
-- Uma execução = uma rodada de uma máquina (agora, no horário marcado ou a cada ciclo da recorrência). O público é
-- resolvido de novo no início de cada execução; cada contato vira uma linha em automation_runs (event_key = id da
-- execução, channel = 'email'): enviado, pulado ou falhou, sempre com o motivo.
create table public.email_marketing_executions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  automation_id uuid not null references public.automations (id) on delete cascade,
  scheduled_for timestamptz not null,
  started_at timestamptz not null default now(),
  status text not null default 'em_andamento' check (status in ('em_andamento', 'concluida', 'falhou')),
  found int not null default 0,        -- contatos que casaram com os filtros
  with_email int not null default 0,   -- com e-mail válido
  ineligible int not null default 0,   -- descadastrados, sem e-mail, etc.
  queued int not null default 0,       -- entraram na fila de envio
  error text,
  filters jsonb
);
create index email_marketing_executions_idx on public.email_marketing_executions (client_id, automation_id, started_at desc);
alter table public.email_marketing_executions enable row level security;
create policy "ver" on public.email_marketing_executions for select
  using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('automacoes'::text))));
-- Sem policy de escrita: só o serviço (motor) cria e atualiza execuções.

alter table public.automation_runs drop constraint automation_runs_canal_check;
alter table public.automation_runs add constraint automation_runs_canal_check check (
  (channel is null and event_key is null) or (channel in ('whatsapp', 'telegram', 'email') and event_key is not null)
);
alter table public.automation_runs add column provider_id text; -- id do provedor (Resend) do e-mail enviado

-- O agendador comum (lembrete, confirmação, encerramento, NPS e máquinas de chat) NÃO pega e-mail: uma execução de
-- marketing com milhares de contatos não pode ocupar o lote de quem precisa sair na hora. O e-mail tem a sua fila.
create or replace function public.claim_automation_runs(batch int default 20)
returns setof public.automation_runs
language plpgsql security definer set search_path = public as $$
begin
  return query
    update automation_runs
    set status = 'processando', claimed_at = now()
    where id in (
      select id from automation_runs
      where ((status = 'agendado' and due_at <= now())
         or (status = 'processando' and claimed_at < now() - interval '10 minutes'))
        and channel is distinct from 'email'
      order by due_at
      limit batch
      for update skip locked
    )
    returning *;
end;
$$;

create or replace function public.claim_email_marketing_runs(batch int default 50)
returns setof public.automation_runs
language plpgsql security definer set search_path = public as $$
begin
  return query
    update automation_runs
    set status = 'processando', claimed_at = now()
    where id in (
      select id from automation_runs
      where ((status = 'agendado' and due_at <= now())
         or (status = 'processando' and claimed_at < now() - interval '10 minutes'))
        and channel = 'email'
      order by due_at
      limit batch
      for update skip locked
    )
    returning *;
end;
$$;
revoke execute on function public.claim_email_marketing_runs(int) from public, anon, authenticated;
grant execute on function public.claim_email_marketing_runs(int) to service_role;

-- Uma empresa nunca aponta para dados de outra: as ligações novas ganham a conferência do client_id (o teste de
-- isolamento falha se alguma tabela nova esquecer).
select public.add_tenant_keys();
