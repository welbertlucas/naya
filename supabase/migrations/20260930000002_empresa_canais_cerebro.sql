-- Dados da empresa, Google Chat e ClickUp como canais, documentos do Cérebro (como no Motriz),
-- nota do Cérebro igual à do Motriz e Radar sem depender de vendas (vendas ficam fora por enquanto).

-- ============ Empresa ============
alter table public.clients
  add column if not exists cnpj text check (cnpj is null or cnpj ~ '^[0-9]{14}$'),
  add column if not exists cep text check (cep is null or cep ~ '^[0-9]{8}$'),
  add column if not exists street text,
  add column if not exists street_number text,
  add column if not exists complement text,
  add column if not exists neighborhood text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists opened_on date;

create or replace function public.update_client_details(target uuid, data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm(target, 'configuracoes') then raise exception 'sem permissão'; end if;
  update clients set
    name = coalesce(nullif(trim(data ->> 'name'), ''), name),
    segment = coalesce(nullif(trim(data ->> 'segment'), ''), segment),
    timezone = case when data ->> 'timezone' in ('America/Noronha', 'America/Sao_Paulo', 'America/Manaus', 'America/Rio_Branco') then data ->> 'timezone' else timezone end,
    city = nullif(trim(data ->> 'city'), ''),
    cnpj = nullif(regexp_replace(coalesce(data ->> 'cnpj', ''), '\D', '', 'g'), ''),
    cep = nullif(regexp_replace(coalesce(data ->> 'cep', ''), '\D', '', 'g'), ''),
    street = nullif(trim(data ->> 'street'), ''),
    street_number = nullif(trim(data ->> 'street_number'), ''),
    complement = nullif(trim(data ->> 'complement'), ''),
    neighborhood = nullif(trim(data ->> 'neighborhood'), ''),
    phone = nullif(trim(data ->> 'phone'), ''),
    email = nullif(lower(trim(data ->> 'email')), ''),
    opened_on = nullif(data ->> 'opened_on', '')::date
  where id = target;
end $$;

-- ============ Canais: Google Chat e ClickUp Chat ============
alter table public.channels drop constraint channels_kind_check;
alter table public.channels add constraint channels_kind_check
  check (kind in ('whatsapp', 'instagram', 'messenger', 'site', 'telegram', 'discord', 'google_chat', 'clickup', 'simulado'));

-- ============ Documentos do Cérebro ============
alter table public.brain_documents
  add column if not exists content text,
  add column if not exists size_bytes int,
  add column if not exists uploaded_by_name text;
alter table public.brain_documents drop constraint brain_documents_kind_check;
alter table public.brain_documents add constraint brain_documents_kind_check
  check (kind in ('pdf', 'docx', 'texto', 'site', 'link', 'planilha', 'documento'));
alter table public.brain_documents drop constraint brain_documents_status_check;
alter table public.brain_documents add constraint brain_documents_status_check
  check (status in ('pendente', 'processando', 'pronto', 'erro'));

-- Converte texto em uuid sem erro (caminhos de arquivo que não começam com o id da empresa).
create or replace function public.try_uuid(v text)
returns uuid language sql immutable as $$
  select case when v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v::uuid end;
$$;

-- Arquivos do Cérebro: pasta privada cerebro/<empresa>/...
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cerebro', 'cerebro', false, 10485760, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/plain', 'text/markdown', 'text/csv'])
on conflict (id) do nothing;
create policy "cérebro: ver" on storage.objects for select to authenticated
  using (bucket_id = 'cerebro' and public.can_access(public.try_uuid(split_part(name, '/', 1))));
create policy "cérebro: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'cerebro' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'cerebro'));
create policy "cérebro: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'cerebro' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'cerebro'));

-- Documento pronto vira trecho de busca (até 20 mil caracteres por documento).
create or replace function public.brain_documents_track()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from brain_chunks where document_id = new.id;
  if new.active and new.status = 'pronto' and length(coalesce(new.content, '')) > 0 then
    insert into brain_chunks (client_id, document_id, content) values (new.client_id, new.id, new.name || ': ' || left(new.content, 20000));
  end if;
  return new;
end $$;
create trigger brain_documents_track after insert or update of content, active, status on public.brain_documents
  for each row execute function public.brain_documents_track();
revoke execute on function public.brain_documents_track() from public, anon, authenticated;

-- ============ Nota do Cérebro (mesmo cálculo do Motriz) ============
-- 70 pontos pelo questionário (com pesos) + até 10 por documentos (5 cada, máx. 2) + até 10 por perguntas aprovadas
-- + 5 por serviços cadastrados + 5 por profissionais cadastrados.
create or replace function public.brain_maturity(target uuid)
returns jsonb language sql stable set search_path = public as $$
  with req(key, label, weight, ord) as (values
    ('sobre', 'O que a empresa faz?', 2, 1), ('diferenciais', 'Por que escolher vocês?', 1, 2), ('publico', 'Quem são os clientes?', 1, 3),
    ('endereco', 'Onde fica e como chegar?', 1, 4), ('horarios', 'Horário de funcionamento', 2, 5), ('contatos', 'Contatos e redes', 1, 6),
    ('nome_ia', 'Como a IA se apresenta?', 1, 7), ('tom', 'Tom de voz', 2, 8), ('evitar', 'Palavras e promessas proibidas', 1, 9),
    ('como_agendar', 'Como funciona o agendamento?', 2, 10), ('pagamento', 'Formas de pagamento', 2, 11), ('convenios', 'Planos, convênios ou parcerias', 1, 12), ('promocoes', 'Promoções em vigor', 1, 13),
    ('cancelamento', 'Cancelamento e remarcação', 2, 14), ('atraso', 'Atrasos e faltas', 1, 15), ('garantia', 'Trocas, reembolso ou garantia', 1, 16), ('preparo', 'Antes e depois do serviço', 1, 17),
    ('nunca', 'O que a IA nunca deve fazer ou dizer', 3, 18), ('transferir', 'Quando passar para uma pessoa', 3, 19), ('urgencias', 'Urgências', 1, 20)
  ),
  answered as (
    select r.*, exists (select 1 from brain_items b where b.client_id = target and b.key = r.key and b.approved and length(trim(b.answer)) >= 3) as ok
    from req r
  ),
  extras as (
    select
      (select count(*) from brain_items where client_id = target and layer = 'faq' and approved) as faqs,
      (select count(*) from brain_items where client_id = target and layer = 'faq' and not approved) as drafts,
      (select count(*) from offerings where client_id = target and active) as offerings,
      (select count(*) from professionals where client_id = target and active) as professionals,
      (select count(*) from brain_documents where client_id = target and active and status = 'pronto') as documents,
      (select count(*) from brain_pending where client_id = target and status = 'aberta') as pending
  )
  select jsonb_build_object(
    'score', least(100, round(
      coalesce((select sum(weight) filter (where ok) from answered), 0) * 70.0 / (select sum(weight) from answered)
      + least(e.documents, 2) * 5 + least(e.faqs, 10) + case when e.offerings > 0 then 5 else 0 end + case when e.professionals > 0 then 5 else 0 end))::int,
    'faqs', e.faqs, 'drafts', e.drafts, 'offerings', e.offerings, 'professionals', e.professionals, 'documents', e.documents, 'pending', e.pending,
    'answered', (select coalesce(jsonb_agg(key), '[]') from answered where ok),
    'next_steps', (select coalesce(jsonb_agg(label order by weight desc, ord), '[]') from (select * from answered where not ok order by weight desc, ord limit 4) x)
  )
  from extras e;
$$;

-- ============ Radar sem vendas: etapa e "mais frequentes" pelas visitas ============
create or replace view public.contact_crm with (security_invoker = true) as
with base as (
  select
    c.*,
    (select ci.channel_kind from contact_identities ci where ci.contact_id = c.id order by ci.created_at limit 1) as channel,
    (select count(*) from sales s where s.contact_id = c.id) as purchases,
    (select coalesce(sum(s.amount), 0) from sales s where s.contact_id = c.id) as revenue,
    (select max(s.sold_at) from sales s where s.contact_id = c.id) as last_purchase_at,
    (select max(a.starts_at) from appointments a where a.contact_id = c.id and a.status = 'compareceu') as last_attended_at,
    (select min(a.starts_at) from appointments a where a.contact_id = c.id and a.status in ('marcado', 'confirmado') and a.starts_at > now()) as next_appointment_at,
    (select a.status from appointments a where a.contact_id = c.id and a.starts_at <= now() and a.status in ('compareceu', 'faltou', 'cancelado') order by a.starts_at desc limit 1) as last_appt_status,
    (select max(a.starts_at) from appointments a where a.contact_id = c.id and a.starts_at <= now()) as last_appt_at,
    (select count(*) from appointments a where a.contact_id = c.id and a.status = 'compareceu') as visit_count,
    exists (
      select 1 from conversations v
      where v.contact_id = c.id and v.status <> 'encerrada'
        and (select m.direction from messages m where m.conversation_id = v.id order by m.created_at desc, m.id desc limit 1) = 'in'
    ) as awaiting_reply,
    n.id as nps_response_id, n.score as nps_score, n.comment as nps_comment, n.created_at as nps_answered_at, n.replied_at as nps_replied_at
  from contacts c
  left join lateral (select * from nps_responses x where x.contact_id = c.id order by x.created_at desc limit 1) n on true
),
calc as (
  select b.*,
    greatest(b.last_message_at, b.last_appt_at) as last_activity,
    case when b.birthday is null then null else
      (make_date(extract(year from now() at time zone 'America/Sao_Paulo')::int + case when to_char(b.birthday, 'MMDD') < to_char(now() at time zone 'America/Sao_Paulo', 'MMDD') then 1 else 0 end,
        extract(month from b.birthday)::int, least(extract(day from b.birthday)::int, 28 + case when extract(month from b.birthday) = 2 then 0 else 3 end))
       - (now() at time zone 'America/Sao_Paulo')::date)
    end as days_to_birthday
  from base b
)
select
  id, client_id, name, phone, email, channel, tags, assigned_to, birthday, notes,
  opted_out_at is not null as opt_out,
  purchases, revenue,
  last_activity,
  case when last_activity is null then null else floor(extract(epoch from now() - last_activity) / 86400)::int end as days_since_activity,
  case when last_purchase_at is null then null else floor(extract(epoch from now() - last_purchase_at) / 86400)::int end as days_since_purchase,
  case when last_attended_at is null then null else floor(extract(epoch from now() - last_attended_at) / 86400)::int end as days_since_attendance,
  days_to_birthday,
  next_appointment_at,
  coalesce(last_appt_status, case when last_message_at is not null then 'mensagem' end) as last_event,
  awaiting_reply,
  case
    when 'perdido' = any (tags) then 'perdido'
    when next_appointment_at is not null then 'agendado'
    when visit_count > 0 then 'cliente'
    when 'interessado' = any (tags) then 'qualificado'
    when last_activity < now() - interval '60 days' then 'perdido'
    when created_at > now() - interval '3 days' then 'novo'
    else 'follow_up'
  end as pipeline_stage,
  coalesce(temperature, case
    when next_appointment_at is not null or ('interessado' = any (tags) and last_activity > now() - interval '3 days') then 'quente'
    when last_activity > now() - interval '14 days' then 'morno'
    else 'frio'
  end) as temperature,
  nps_response_id, nps_score,
  case when nps_score is null then null when nps_score >= 9 then 'promotor' when nps_score >= 7 then 'passivo' else 'detrator' end as nps_category,
  nps_comment, nps_answered_at, nps_replied_at,
  visit_count as visits
from calc;

-- Anúncios em ordem de contatos e agendamentos (vendas ficam fora por enquanto).
create or replace function public.ads_return(target uuid, date_from timestamptz, date_to timestamptz)
returns table (ad_id uuid, name text, contacts bigint, booked bigint, sales bigint, revenue numeric)
language sql stable set search_path = public as $$
  select a.id, coalesce(a.name, 'Anúncio ' || a.external_id),
    (select count(*) from contacts c where c.ad_id = a.id and c.created_at >= date_from and c.created_at < date_to),
    (select count(*) from appointments p join contacts c on c.id = p.contact_id
      where c.ad_id = a.id and p.created_at >= date_from and p.created_at < date_to and p.status <> 'cancelado'),
    (select count(*) from sales s where s.ad_id = a.id and s.sold_at >= date_from and s.sold_at < date_to),
    (select coalesce(sum(s.amount), 0) from sales s where s.ad_id = a.id and s.sold_at >= date_from and s.sold_at < date_to)
  from ads a
  where a.client_id = target
  order by 3 desc, 4 desc;
$$;

-- Relatório de quem mais veio (visitas), no lugar de quem mais comprou.
create or replace function public.report_top_visitors(target uuid, date_from timestamptz, date_to timestamptz, lim int default 10)
returns table (contact_id uuid, name text, visits bigint, no_shows bigint)
language sql stable set search_path = public as $$
  select c.id, coalesce(c.name, 'Sem nome'),
    count(a.id) filter (where a.status = 'compareceu'),
    count(a.id) filter (where a.status = 'faltou')
  from contacts c join appointments a on a.contact_id = c.id and a.starts_at >= date_from and a.starts_at < date_to
  where c.client_id = target
  group by c.id, c.name
  having count(a.id) filter (where a.status = 'compareceu') > 0
  order by 3 desc, 2
  limit greatest(1, least(lim, 500));
$$;

-- ============ Últimas mudanças do Cérebro: o quê e quem ============
alter table public.brain_history add column if not exists detail text, add column if not exists by_name text;
alter table public.brain_history drop constraint brain_history_action_check;
alter table public.brain_history add constraint brain_history_action_check check (action in ('criou', 'alterou', 'apagou', 'desfez', 'documento'));

create or replace function public.brain_items_track()
returns trigger language plpgsql security definer set search_path = public as $$
declare who text;
begin
  who := public.my_name(coalesce(new.client_id, old.client_id));
  if tg_op = 'DELETE' then
    if exists (select 1 from clients where id = old.client_id) then
      insert into brain_history (client_id, item_id, action, before, user_id, detail, by_name)
      values (old.client_id, null, 'apagou', to_jsonb(old), auth.uid(), coalesce(old.question, old.key), who);
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.answer is not distinct from old.answer and new.question is not distinct from old.question and new.approved is not distinct from old.approved then
    return new;
  end if;
  insert into brain_history (client_id, item_id, action, before, after, user_id, detail, by_name)
  values (new.client_id, new.id, case when tg_op = 'INSERT' then 'criou' else 'alterou' end, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid(),
    case when new.layer = 'faq' then 'Pergunta: ' || coalesce(new.question, '') else 'Questionário: ' || coalesce(new.question, new.key) end, who);
  delete from brain_chunks where item_id = new.id;
  if length(trim(new.answer)) > 0 and new.approved then
    insert into brain_chunks (client_id, item_id, content) values (new.client_id, new.id, coalesce(new.question || ': ', '') || new.answer);
  end if;
  return new;
end $$;
revoke execute on function public.brain_items_track() from public, anon, authenticated;

create or replace function public.brain_documents_log()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from clients where id = old.client_id) then
      insert into brain_history (client_id, action, detail, by_name, user_id) values (old.client_id, 'documento', 'Removido: ' || old.name, public.my_name(old.client_id), auth.uid());
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' or new.active is distinct from old.active or new.status is distinct from old.status then
    insert into brain_history (client_id, action, detail, by_name, user_id) values (new.client_id, 'documento',
      case when tg_op = 'INSERT' then 'Adicionado: ' when not new.active then 'Pausado: ' when new.status = 'erro' then 'Erro na leitura: ' else 'Atualizado: ' end || new.name,
      public.my_name(new.client_id), auth.uid());
  end if;
  return coalesce(new, old);
end $$;
create trigger brain_documents_log after insert or update of active, status or delete on public.brain_documents
  for each row execute function public.brain_documents_log();
revoke execute on function public.brain_documents_log() from public, anon, authenticated;
