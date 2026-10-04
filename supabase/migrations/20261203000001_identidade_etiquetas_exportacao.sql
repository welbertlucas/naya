-- IDENTIDADE DOS CONTATOS, ETIQUETAS COMO RECURSO E EXPORTAÇÃO AUDITADA.
--  * resolução de contato: cadastro mesclado (merged_*), marca de revisão e registro de cada decisão (contact_resolution_log)
--  * fusão segura (merge_contacts_*): move TODAS as ligações, junta etiquetas e notas, recusa a fusão se alguma ligação não puder ser preservada,
--    preserva o histórico imutável de questionários (o cadastro antigo fica "mesclado em X", não é apagado) e grava auditoria (contact_merge_log)
--  * etiquetas: registro próprio (tags) com nome normalizado, cor, descrição, arquivar; os contatos continuam guardando os nomes (contacts.tags)
--  * exportação: registro de quem exportou o quê (export_log)

-- ---------------------------------------------------------------------------------------------------------------
-- Contatos
-- ---------------------------------------------------------------------------------------------------------------
alter table public.contacts
  add column if not exists merged_into uuid references public.contacts (id),
  add column if not exists merged_at timestamptz,
  add column if not exists merged_by_name text,
  add column if not exists needs_review boolean not null default false;
create index if not exists contacts_merged_idx on public.contacts (merged_into) where merged_into is not null;
create index if not exists contacts_tags_gin_idx on public.contacts using gin (tags);

-- Cadastros mesclados saem das listas do CRM (a view é a mesma, com o filtro a mais).
do $$
declare d text; opts text;
begin
  d := regexp_replace(pg_get_viewdef('public.contact_crm'::regclass, true), ';\s*$', '');
  d := regexp_replace(d, '(ON true\s*)\)\s*,\s*calc AS', E'\\1 WHERE c.merged_into IS NULL ), calc AS');
  if position('c.merged_into IS NULL' in d) = 0 then raise exception 'contact_crm: não achei onde filtrar os cadastros mesclados'; end if;
  select case when reloptions @> array['security_invoker=true'] then ' with (security_invoker = true)' else '' end into opts from pg_class where oid = 'public.contact_crm'::regclass;
  execute 'create or replace view public.contact_crm' || coalesce(opts, '') || ' as ' || d;
end $$;

-- ---------------------------------------------------------------------------------------------------------------
-- Registros de auditoria (só leitura para a sessão; quem grava é o servidor / as funções)
-- ---------------------------------------------------------------------------------------------------------------
create table public.contact_resolution_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  origin text not null check (origin in ('ia', 'atendente', 'autocadastro', 'importacao', 'canal', 'indicacao', 'agendamento')),
  action text not null check (action in ('reutilizado', 'criado', 'criado_para_revisar', 'criado_confirmado', 'bloqueado', 'confirmar', 'ignorado')),
  classe text not null check (classe in ('forte', 'possivel', 'novo')),
  contact_id uuid references public.contacts (id) on delete set null,
  matched_ids uuid[] not null default '{}',
  reasons jsonb not null default '[]',
  actor_name text,
  created_at timestamptz not null default now()
);
create index contact_resolution_log_client_idx on public.contact_resolution_log (client_id, created_at desc);

create table public.contact_merge_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  survivor_id uuid references public.contacts (id) on delete set null,
  duplicate_id uuid not null,                       -- sem chave: o cadastro antigo pode ter sido apagado
  mode text not null check (mode in ('apagado', 'arquivado')),
  moved jsonb not null default '{}',                -- quantos registros de cada ligação foram para o cadastro que ficou
  choices jsonb not null default '{}',
  snapshot jsonb not null,                          -- retrato do cadastro antigo antes da fusão (base para um "desfazer" futuro)
  merged_by_name text,
  merged_at timestamptz not null default now()
);

create table public.export_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  user_id uuid,
  user_name text,
  dataset text not null,
  scope text not null check (scope in ('selecionados', 'filtro', 'todos')),
  record_count int not null check (record_count >= 0),
  fields text[] not null default '{}',
  filters jsonb not null default '{}',
  file_name text,
  created_at timestamptz not null default now()
);
create index export_log_client_idx on public.export_log (client_id, created_at desc);

alter table public.contact_resolution_log enable row level security;
alter table public.contact_merge_log enable row level security;
alter table public.export_log enable row level security;
create policy "ver" on public.contact_resolution_log for select using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('clientes'))));
-- (a auditoria só é gravada pelo servidor, com a chave de serviço: ninguém forja registro pelo painel)
create policy "ver" on public.contact_merge_log for select using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('clientes'))));
create policy "ver" on public.export_log for select using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('configuracoes'))));

-- ---------------------------------------------------------------------------------------------------------------
-- Fusão segura
-- ---------------------------------------------------------------------------------------------------------------
-- O que a fusão vai mover e o que impede: contagens por ligação (usado pela prévia e pela própria fusão).
create or replace function public.contact_merge_scan(survivor uuid, dup uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare mv jsonb := '{}'; cf jsonb := '{}'; n int;
begin
  mv := jsonb_build_object(
    'agendamentos', (select count(*) from appointments where contact_id = dup),
    'conversas', (select count(*) from conversations where contact_id = dup),
    'identidades_de_canal', (select count(*) from contact_identities where contact_id = dup),
    'memoria_da_ia', (select count(*) from contact_memory where contact_id = dup),
    'tarefas_do_radar', (select count(*) from crm_tasks where contact_id = dup),
    'execucoes_de_maquinas', (select count(*) from automation_runs where contact_id = dup),
    'convites_nps', (select count(*) from nps_invites where contact_id = dup),
    'respostas_nps', (select count(*) from nps_responses where contact_id = dup),
    'convites_de_pesquisa', (select count(*) from survey_invites where contact_id = dup),
    'vendas', (select count(*) from sales where contact_id = dup),
    'recompensas_de_indicacao', (select count(*) from referral_rewards where contact_id = dup),
    'indicacoes_como_indicado', (select count(*) from referrals where referred_contact_id = dup),
    'indicacoes_como_indicador', (select count(*) from referrers where contact_id = dup),
    'questionarios_enviados_abertos', (select count(*) from questionnaire_assignments where contact_id = dup and response_id is null));
  -- impedimentos: ligações com regra de unicidade que já existem no cadastro que fica
  select count(*) into n from automation_runs r where r.contact_id = dup and (
    (r.event_key is not null and r.channel is not null and exists (select 1 from automation_runs s where s.contact_id = survivor and s.automation_id = r.automation_id and s.event_key = r.event_key and s.step = r.step and s.channel = r.channel))
    or (r.conversation_id is null and r.event_key is null and exists (select 1 from automation_runs s where s.contact_id = survivor and s.automation_id = r.automation_id and s.appointment_id is not distinct from r.appointment_id and s.step = r.step and s.conversation_id is null and s.event_key is null)));
  if n > 0 then cf := cf || jsonb_build_object('execucoes_de_maquinas_repetidas', n); end if;
  select count(*) into n from referrers r where r.contact_id = dup and exists (select 1 from referrers s where s.contact_id = survivor and s.program_id = r.program_id);
  if n > 0 then cf := cf || jsonb_build_object('indicador_no_mesmo_programa', n); end if;
  select count(*) into n from referrals r where r.referred_contact_id = dup and exists (select 1 from referrals s where s.referred_contact_id = survivor);
  if n > 0 then cf := cf || jsonb_build_object('indicado_duas_vezes', n); end if;
  return jsonb_build_object('mover', mv, 'impedimentos', cf, 'historico_protegido', public.contact_has_protected_history(dup));
end $$;

create or replace function public.merge_contacts_core(survivor uuid, dup uuid, by_name text, choices jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare s contacts; d contacts; scan jsonb; moved jsonb := '{}'; n int; protected boolean; mode text; snap jsonb; patch jsonb := '{}'; f text; sv jsonb; dv jsonb; ch text; fk record; left_over bigint; leftover jsonb := '{}'; q text;
  fields text[] := array['name','phone','email','cpf','birthday','source','assigned_to','temperature','pipeline_stage','cep','street','street_number','complement','neighborhood','city','ad_id'];
begin
  if survivor = dup then raise exception 'Escolha dois contatos diferentes.' using errcode = 'P0001'; end if;
  select * into s from contacts where id = survivor for update;
  select * into d from contacts where id = dup for update;
  if s.id is null or d.id is null or s.client_id <> d.client_id then raise exception 'Contatos não encontrados na mesma empresa.' using errcode = 'P0001'; end if;
  if s.merged_into is not null or d.merged_into is not null then raise exception 'Um dos contatos já foi mesclado em outro.' using errcode = 'P0001'; end if;
  scan := public.contact_merge_scan(survivor, dup);
  if scan -> 'impedimentos' <> '{}'::jsonb then
    raise exception 'Não dá para mesclar sem perder informação (%). Resolva isso antes.', scan -> 'impedimentos' using errcode = 'P0001';
  end if;
  snap := to_jsonb(d);
  protected := (scan ->> 'historico_protegido')::boolean;

  -- Envios de questionário em aberto: se o cadastro que fica já tem um aberto do mesmo questionário, o do antigo é cancelado (não há resposta a perder).
  update questionnaire_assignments a set status = 'cancelado' where a.contact_id = dup and a.response_id is null and a.status in ('pendente', 'enviado')
    and exists (select 1 from questionnaire_assignments b where b.contact_id = survivor and b.questionnaire_id = a.questionnaire_id and b.status in ('pendente', 'enviado'));
  get diagnostics n = row_count;
  moved := moved || jsonb_build_object('questionarios_cancelados_por_repeticao', n);

  update appointments set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('agendamentos', n);
  update conversations set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('conversas', n);
  update contact_identities set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('identidades_de_canal', n);
  update contact_memory set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('memoria_da_ia', n);
  update crm_tasks set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('tarefas_do_radar', n);
  update automation_runs set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('execucoes_de_maquinas', n);
  update nps_invites set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('convites_nps', n);
  update nps_responses set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('respostas_nps', n);
  update survey_invites set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('convites_de_pesquisa', n);
  update sales set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('vendas', n);
  update referral_rewards set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('recompensas_de_indicacao', n);
  update referrals set referred_contact_id = survivor where referred_contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('indicacoes_como_indicado', n);
  update referrers set contact_id = survivor where contact_id = dup; get diagnostics n = row_count; moved := moved || jsonb_build_object('indicacoes_como_indicador', n);
  update contact_merge_log set survivor_id = survivor where survivor_id = dup;
  update contacts set merged_into = survivor where merged_into = dup; -- cadastros que já tinham sido mesclados neste passam a apontar para o que fica
  update questionnaire_assignments set contact_id = survivor where contact_id = dup and response_id is null; get diagnostics n = row_count; moved := moved || jsonb_build_object('questionarios_enviados', n);

  -- Conferência geral: qualquer outra tabela que aponte para o cadastro antigo (inclusive tabelas futuras) impede a fusão. Só o histórico imutável
  -- de questionários pode ficar para trás.
  for fk in
    select conrelid::regclass::text as tabela, a.attname as coluna from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.contacts'::regclass and array_length(c.conkey, 1) = 1
      and conrelid::regclass::text not in ('contacts', 'questionnaire_responses', 'questionnaire_acceptances', 'questionnaire_assignments', 'contact_resolution_log', 'contact_merge_log')
  loop
    execute format('select count(*) from %s where %I = $1', fk.tabela, fk.coluna) into left_over using dup;
    if left_over > 0 then leftover := leftover || jsonb_build_object(fk.tabela, left_over); end if;
  end loop;
  if leftover <> '{}'::jsonb then raise exception 'A fusão não consegue preservar todos os vínculos (%). Nada foi alterado.', leftover using errcode = 'P0001'; end if;
  if not protected and exists (select 1 from questionnaire_assignments where contact_id = dup) then
    raise exception 'A fusão não consegue preservar todos os vínculos. Nada foi alterado.' using errcode = 'P0001';
  end if;

  -- Campos: o cadastro que fica vence, os vazios são preenchidos com os do antigo; "choices" pode mandar o do antigo campo a campo.
  update contacts set phone = null, email = null, cpf = null where id = dup;
  foreach f in array fields loop
    sv := to_jsonb(s) -> f; dv := to_jsonb(d) -> f; ch := coalesce(choices ->> f, 'survivor');
    if ch = 'duplicate' and dv <> 'null'::jsonb then patch := patch || jsonb_build_object(f, dv);
    elsif sv = 'null'::jsonb or sv is null then patch := patch || jsonb_build_object(f, dv);
    else patch := patch || jsonb_build_object(f, sv); end if;
  end loop;
  update contacts c set
    name = r.name, phone = r.phone, email = r.email, cpf = r.cpf, birthday = r.birthday, source = coalesce(r.source, c.source), assigned_to = r.assigned_to,
    temperature = r.temperature, pipeline_stage = r.pipeline_stage, cep = r.cep, street = r.street, street_number = r.street_number, complement = r.complement,
    neighborhood = r.neighborhood, city = r.city, ad_id = r.ad_id,
    tags = array(select distinct x from unnest(s.tags || d.tags) x),
    notes = case when nullif(btrim(s.notes), '') is not null and nullif(btrim(d.notes), '') is not null then s.notes || E'\n\n— Do cadastro mesclado:\n' || d.notes else coalesce(nullif(btrim(s.notes), ''), nullif(btrim(d.notes), '')) end,
    opted_out_at = least(s.opted_out_at, d.opted_out_at), email_opted_out_at = least(s.email_opted_out_at, d.email_opted_out_at),
    consent_at = least(s.consent_at, d.consent_at), consent_channel = case when d.consent_at is not null and (s.consent_at is null or d.consent_at < s.consent_at) then d.consent_channel else s.consent_channel end,
    last_message_at = greatest(s.last_message_at, d.last_message_at), created_at = least(s.created_at, d.created_at),
    photo_path = coalesce(s.photo_path, d.photo_path), photo_checked_at = coalesce(s.photo_checked_at, d.photo_checked_at), needs_review = false
  from jsonb_populate_record(null::public.contacts, patch) r where c.id = survivor;

  if protected then
    update contacts set merged_into = survivor, merged_at = now(), merged_by_name = by_name, tags = '{}', needs_review = false where id = dup;
    mode := 'arquivado';
  else
    delete from contacts where id = dup;
    mode := 'apagado';
  end if;
  insert into contact_merge_log (client_id, survivor_id, duplicate_id, mode, moved, choices, snapshot, merged_by_name)
    values (s.client_id, survivor, dup, mode, moved, coalesce(choices, '{}'), snap, by_name);
  return jsonb_build_object('modo', mode, 'movidos', moved, 'sobrevivente', survivor);
end $$;

create or replace function public.merge_contacts(survivor uuid, dup uuid, choices jsonb default '{}') returns jsonb language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  select client_id into owner from contacts where id = survivor;
  if owner is null or not public.has_perm(owner, 'clientes') then raise exception 'sem acesso a este contato' using errcode = '42501'; end if;
  return public.merge_contacts_core(survivor, dup, coalesce(public.my_name(owner), 'Equipe'), coalesce(choices, '{}'));
end $$;

create or replace function public.merge_contacts_preview(survivor uuid, dup uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare owner uuid; other uuid;
begin
  select client_id into owner from contacts where id = survivor;
  select client_id into other from contacts where id = dup;
  if owner is null or other is distinct from owner or not public.has_perm(owner, 'clientes') then raise exception 'sem acesso a este contato' using errcode = '42501'; end if;
  return public.contact_merge_scan(survivor, dup);
end $$;

revoke execute on function public.contact_merge_scan(uuid, uuid), public.merge_contacts_core(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.contact_merge_scan(uuid, uuid), public.merge_contacts_core(uuid, uuid, text, jsonb) to service_role;
revoke execute on function public.merge_contacts(uuid, uuid, jsonb), public.merge_contacts_preview(uuid, uuid) from public, anon;
grant execute on function public.merge_contacts(uuid, uuid, jsonb), public.merge_contacts_preview(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- Etiquetas como recurso
-- ---------------------------------------------------------------------------------------------------------------
create or replace function public.tag_key(t text) returns text language sql immutable as $$
  select regexp_replace(translate(lower(btrim(coalesce(t, ''))), 'áàâãäéèêëíìîïóòôõöúùûüçñ', 'aaaaaeeeeiiiiooooouuuucn'), '\s+', ' ', 'g')
$$;

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 30),
  name_key text not null,
  color text not null default '#64748b' check (color ~ '^#[0-9a-fA-F]{6}$'),
  description text check (description is null or length(description) <= 200),
  origin text not null default 'usuario' check (origin in ('usuario', 'automatico')),
  archived_at timestamptz,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (client_id, name_key)
);
alter table public.tags enable row level security;
-- Leitura para quem lida com contatos; escrita só pelas funções abaixo (confere a permissão e as dependências).
create policy "ver" on public.tags for select using ((select public.is_staff()) or client_id = any (array(select public.perm_clients('clientes'))) or client_id = any (array(select public.perm_clients('conversas'))));

-- Quem cadastrou etiquetas antes do registro existir: entram como "automático".
insert into public.tags (client_id, name, name_key, origin)
  select distinct on (client_id, public.tag_key(left(btrim(t), 30))) client_id, lower(left(btrim(t), 30)), public.tag_key(left(btrim(t), 30)), 'automatico'
  from public.contacts, unnest(tags) t where btrim(t) <> '' on conflict do nothing;  -- (left 30: a importação de planilha não limitava o tamanho; o registro limita)

-- Toda marcação de contato (conversa, IA, importação, tela) passa pelo registro: nome oficial (sem duplicar por acento/maiúscula) e etiqueta nova entra sozinha.
create or replace function public.contacts_tags_canonical() returns trigger language plpgsql security definer set search_path = public as $$
declare t text; k text; canon text; out text[] := '{}';
begin
  if new.tags is null or cardinality(new.tags) = 0 then return new; end if;
  foreach t in array new.tags loop
    t := lower(left(btrim(t), 30));
    continue when t = '';
    k := public.tag_key(t);
    select name into canon from tags where client_id = new.client_id and name_key = k;
    if canon is null then
      insert into tags (client_id, name, name_key, origin) values (new.client_id, t, k, 'automatico') on conflict (client_id, name_key) do nothing;
      select name into canon from tags where client_id = new.client_id and name_key = k;
    end if;
    if not (canon = any (out)) then out := out || canon; end if;
  end loop;
  new.tags := out;
  return new;
end $$;
create trigger contacts_tags_canonical before insert or update of tags on public.contacts for each row execute function public.contacts_tags_canonical();

-- Onde a etiqueta é usada (impede mexer em quem tem dependência).
create or replace function public.tag_usage(target uuid, tag_name text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'contatos', (select count(*) from contacts where client_id = target and tag_name = any (tags) and merged_into is null),
    'maquinas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name)) from automations where client_id = target and archived_at is null and coalesce(audience -> 'tags_any', '[]'::jsonb) @> to_jsonb(tag_name)), '[]'::jsonb),
    'campanhas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name)) from campaigns where client_id = target and status in ('rascunho', 'agendada', 'na_fila')
      and (coalesce(audience -> 'tags', '[]'::jsonb) @> to_jsonb(tag_name) or coalesce(audience -> 'tags_any', '[]'::jsonb) @> to_jsonb(tag_name) or coalesce(audience -> 'conditions' -> 'tags_any', '[]'::jsonb) @> to_jsonb(tag_name))), '[]'::jsonb),
    'filtros', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name)) from crm_filters where client_id = target and coalesce(conditions -> 'tags_any', '[]'::jsonb) @> to_jsonb(tag_name)), '[]'::jsonb));
$$;

create or replace function public.tags_overview(target uuid) returns table (id uuid, name text, color text, description text, origin text, archived boolean, contatos bigint, maquinas int, campanhas int, filtros int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm(target, 'clientes') then raise exception 'sem acesso aos contatos' using errcode = '42501'; end if;
  return query
    select t.id, t.name, t.color, t.description, t.origin, t.archived_at is not null,
      (select count(*) from contacts c where c.client_id = target and t.name = any (c.tags) and c.merged_into is null),
      jsonb_array_length(public.tag_usage(target, t.name) -> 'maquinas'), jsonb_array_length(public.tag_usage(target, t.name) -> 'campanhas'), jsonb_array_length(public.tag_usage(target, t.name) -> 'filtros')
    from tags t where t.client_id = target order by (t.archived_at is not null), 7 desc, t.name;
end $$;

create or replace function public.tag_check(target uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin if not public.has_perm(target, 'clientes') then raise exception 'sem acesso aos contatos' using errcode = '42501'; end if; end $$;

create or replace function public.tag_blockers(target uuid, tag_name text) returns text language plpgsql stable security definer set search_path = public as $$
declare u jsonb := public.tag_usage(target, tag_name); parts text[] := '{}';
begin
  if jsonb_array_length(u -> 'maquinas') > 0 then parts := parts || ('Máquinas: ' || (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(u -> 'maquinas') x)); end if;
  if jsonb_array_length(u -> 'campanhas') > 0 then parts := parts || ('campanhas: ' || (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(u -> 'campanhas') x)); end if;
  if jsonb_array_length(u -> 'filtros') > 0 then parts := parts || ('filtros salvos: ' || (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(u -> 'filtros') x)); end if;
  return case when array_length(parts, 1) is null then null else array_to_string(parts, '; ') end;
end $$;

create or replace function public.tag_create(target uuid, new_name text, new_color text default '#64748b', new_description text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare nm text := lower(left(btrim(coalesce(new_name, '')), 30)); k text; existing text; id uuid;
begin
  perform public.tag_check(target);
  if nm = '' then raise exception 'Escreva o nome da etiqueta.' using errcode = 'P0001'; end if;
  k := public.tag_key(nm);
  select name into existing from tags where client_id = target and name_key = k;
  if existing is not null then raise exception 'Já existe a etiqueta “%”.', existing using errcode = 'P0001'; end if;
  insert into tags (client_id, name, name_key, color, description, origin, created_by_name)
    values (target, nm, k, coalesce(nullif(new_color, ''), '#64748b'), nullif(btrim(coalesce(new_description, '')), ''), 'usuario', public.my_name(target)) returning tags.id into id;
  return id;
end $$;

create or replace function public.tag_update(target uuid, tag_id uuid, new_name text, new_color text, new_description text) returns int
language plpgsql security definer set search_path = public as $$
declare t tags; nm text := lower(left(btrim(coalesce(new_name, '')), 30)); k text; other text; blockers text; n int := 0;
begin
  perform public.tag_check(target);
  select * into t from tags where id = tag_id and client_id = target;
  if t.id is null then raise exception 'Etiqueta não encontrada.' using errcode = 'P0001'; end if;
  if nm = '' then raise exception 'Escreva o nome da etiqueta.' using errcode = 'P0001'; end if;
  k := public.tag_key(nm);
  if nm <> t.name then
    select name into other from tags where client_id = target and name_key = k and id <> t.id;
    if other is not null then raise exception 'Já existe a etiqueta “%”. Use “Juntar” para unir as duas.', other using errcode = 'P0001'; end if;
    blockers := public.tag_blockers(target, t.name);
    if blockers is not null then raise exception 'Não dá para renomear: a etiqueta é usada em %. Ajuste lá antes.', blockers using errcode = 'P0001'; end if;
  end if;
  -- o registro muda primeiro: o gatilho dos contatos procura o nome oficial nele (senão criaria a etiqueta nova como "automática" e duplicaria)
  update tags set name = nm, name_key = k, color = coalesce(nullif(new_color, ''), color), description = nullif(btrim(coalesce(new_description, '')), '') where id = t.id;
  if nm <> t.name then
    update contacts set tags = array_replace(tags, t.name, nm) where client_id = target and t.name = any (tags);
    get diagnostics n = row_count;
  end if;
  return n;
end $$;

create or replace function public.tag_merge(target uuid, from_id uuid, into_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare a tags; b tags; blockers text; n int;
begin
  perform public.tag_check(target);
  select * into a from tags where id = from_id and client_id = target;
  select * into b from tags where id = into_id and client_id = target;
  if a.id is null or b.id is null or a.id = b.id then raise exception 'Escolha duas etiquetas diferentes.' using errcode = 'P0001'; end if;
  blockers := public.tag_blockers(target, a.name);
  if blockers is not null then raise exception 'Não dá para juntar: “%” é usada em %. Ajuste lá antes.', a.name, blockers using errcode = 'P0001'; end if;
  update contacts set tags = array_replace(tags, a.name, b.name) where client_id = target and a.name = any (tags);
  get diagnostics n = row_count;
  delete from tags where id = a.id;
  return n;
end $$;

create or replace function public.tag_archive(target uuid, tag_id uuid, archive boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.tag_check(target);
  update tags set archived_at = case when archive then now() else null end where id = tag_id and client_id = target;
end $$;

create or replace function public.tag_delete(target uuid, tag_id uuid) returns int language plpgsql security definer set search_path = public as $$
declare t tags; blockers text; n int;
begin
  perform public.tag_check(target);
  select * into t from tags where id = tag_id and client_id = target;
  if t.id is null then raise exception 'Etiqueta não encontrada.' using errcode = 'P0001'; end if;
  blockers := public.tag_blockers(target, t.name);
  if blockers is not null then raise exception 'Não dá para excluir: a etiqueta é usada em %. Ajuste lá antes.', blockers using errcode = 'P0001'; end if;
  update contacts set tags = array_remove(tags, t.name) where client_id = target and t.name = any (tags);
  get diagnostics n = row_count;
  delete from tags where id = t.id;
  return n;
end $$;

-- Aplica ou tira uma etiqueta de vários contatos (cria a etiqueta se for nova, ao adicionar). Devolve quantos contatos mudaram.
create or replace function public.contacts_tag_apply(target uuid, tag_name text, contact_ids uuid[], remove boolean default false) returns int
language plpgsql security definer set search_path = public as $$
declare nm text := lower(left(btrim(coalesce(tag_name, '')), 30)); canon text; n int;
begin
  perform public.tag_check(target);
  if nm = '' then raise exception 'Escolha a etiqueta.' using errcode = 'P0001'; end if;
  select name into canon from tags where client_id = target and name_key = public.tag_key(nm);
  if remove then
    if canon is null then return 0; end if;
    update contacts set tags = array_remove(tags, canon) where client_id = target and id = any (contact_ids) and canon = any (tags) and merged_into is null;
  else
    if canon is null then perform public.tag_create(target, nm); canon := nm; end if;
    update contacts set tags = tags || canon where client_id = target and id = any (contact_ids) and not (canon = any (tags)) and merged_into is null;
  end if;
  get diagnostics n = row_count;
  return n;
end $$;

-- As funções de etiqueta da Etapa 1 mexiam nos contatos sem passar pelo registro nem pelas dependências: saem.
drop function if exists public.rename_contact_tag(uuid, text, text);
drop function if exists public.delete_contact_tag(uuid, text);
drop function if exists public.contact_tag_counts(uuid);

revoke execute on function public.tag_usage(uuid, text), public.tag_blockers(uuid, text), public.tag_check(uuid) from public, anon, authenticated;
grant execute on function public.tag_usage(uuid, text), public.tag_blockers(uuid, text), public.tag_check(uuid) to service_role;
revoke execute on function public.tags_overview(uuid), public.tag_create(uuid, text, text, text), public.tag_update(uuid, uuid, text, text, text), public.tag_merge(uuid, uuid, uuid),
  public.tag_archive(uuid, uuid, boolean), public.tag_delete(uuid, uuid), public.contacts_tag_apply(uuid, text, uuid[], boolean) from public, anon;
grant execute on function public.tags_overview(uuid), public.tag_create(uuid, text, text, text), public.tag_update(uuid, uuid, text, text, text), public.tag_merge(uuid, uuid, uuid),
  public.tag_archive(uuid, uuid, boolean), public.tag_delete(uuid, uuid), public.contacts_tag_apply(uuid, text, uuid[], boolean) to authenticated;

-- Uma empresa nunca aponta para dados de outra.
select public.add_tenant_keys();
