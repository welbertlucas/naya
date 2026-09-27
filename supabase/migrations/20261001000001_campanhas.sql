-- Campanhas (como o "Marketing digital" do Motriz): Indicações (link de afiliado), Criador de artes e Legendas e copys.
-- Vendas ficam fora por enquanto: a indicação vale quando o indicado agenda ou comparece.

-- ============ Indicações ============
create table public.referral_programs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  active boolean not null default true,
  reward_type text not null check (reward_type in ('desconto_pct', 'desconto_valor', 'credito', 'servico', 'brinde', 'pontos')),
  reward_value numeric(12, 2),
  reward_offering_id uuid references public.offerings (id) on delete set null,
  reward_description text,
  friend_reward_type text check (friend_reward_type in ('desconto_pct', 'desconto_valor', 'servico', 'brinde')),
  friend_reward_value numeric(12, 2),
  friend_reward_offering_id uuid references public.offerings (id) on delete set null,
  friend_reward_description text,
  trigger text not null default 'compareceu' check (trigger in ('agendou', 'compareceu')),
  max_rewards int check (max_rewards is null or max_rewards > 0),
  reward_valid_days int check (reward_valid_days is null or reward_valid_days > 0),
  invite_message text,
  terms text,
  created_by_name text,
  created_at timestamptz not null default now()
);

create table public.referrers (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  program_id uuid not null references public.referral_programs (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9-]{3,30}$'),
  portal_token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  active boolean not null default true,
  invited_at timestamptz,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (program_id, contact_id)
);

create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  program_id uuid not null references public.referral_programs (id) on delete cascade,
  referrer_id uuid not null references public.referrers (id) on delete cascade,
  referred_contact_id uuid not null references public.contacts (id) on delete cascade,
  status text not null default 'lead' check (status in ('lead', 'agendou', 'compareceu', 'invalida')),
  invalid_reason text,
  source text not null default 'link' check (source in ('link', 'manual')),
  scheduled_at timestamptz,
  converted_at timestamptz,
  created_by_name text,
  created_at timestamptz not null default now(),
  unique (client_id, referred_contact_id)
);
create index referrals_referrer_idx on public.referrals (referrer_id, created_at desc);

create table public.referral_rewards (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  referral_id uuid not null references public.referrals (id) on delete cascade,
  beneficiary text not null check (beneficiary in ('indicador', 'indicado')),
  contact_id uuid not null references public.contacts (id) on delete cascade,
  description text not null,
  value numeric(12, 2),
  status text not null default 'liberado' check (status in ('liberado', 'resgatado', 'expirado', 'cancelado')),
  expires_on date,
  redeemed_at timestamptz,
  redeemed_by_name text,
  created_at timestamptz not null default now()
);
create index referral_rewards_idx on public.referral_rewards (client_id, status, created_at desc);

-- Texto da recompensa a partir da regra (R$ no formato brasileiro).
create or replace function public.referral_reward_text(kind text, val numeric, offering uuid, descr text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim(descr), ''), case kind
    when 'desconto_pct' then round(val)::text || '% de desconto'
    when 'desconto_valor' then 'R$ ' || translate(to_char(val, 'FM999,999,990.00'), ',.', '.,') || ' de desconto'
    when 'credito' then 'R$ ' || translate(to_char(val, 'FM999,999,990.00'), ',.', '.,') || ' de crédito'
    when 'servico' then coalesce((select name from offerings where id = offering), 'Serviço') || ' grátis'
    when 'pontos' then round(val)::text || ' pontos'
    else 'Brinde' end);
$$;

-- A agenda do indicado move a indicação (agendou → compareceu) e libera a recompensa de quem indicou.
create or replace function public.referrals_on_appointment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r referrals%rowtype;
  p referral_programs%rowtype;
  ref referrers%rowtype;
  given int;
begin
  select * into r from referrals where referred_contact_id = new.contact_id and client_id = new.client_id and status <> 'invalida';
  if r.id is null or new.created_at < r.created_at - interval '1 day' then return new; end if;
  select * into p from referral_programs where id = r.program_id;
  if new.status <> 'cancelado' and r.status = 'lead' then
    update referrals set status = 'agendou', scheduled_at = coalesce(scheduled_at, now()) where id = r.id;
    r.status := 'agendou';
  end if;
  if new.status = 'compareceu' and r.status in ('lead', 'agendou') then
    update referrals set status = 'compareceu', converted_at = coalesce(converted_at, now()), scheduled_at = coalesce(scheduled_at, now()) where id = r.id;
    r.status := 'compareceu';
  end if;
  if p.active and ((p.trigger = 'agendou' and r.status in ('agendou', 'compareceu')) or (p.trigger = 'compareceu' and r.status = 'compareceu'))
     and not exists (select 1 from referral_rewards where referral_id = r.id and beneficiary = 'indicador') then
    select * into ref from referrers where id = r.referrer_id;
    select count(*) into given from referral_rewards w join referrals x on x.id = w.referral_id
      where x.referrer_id = ref.id and w.beneficiary = 'indicador' and w.status <> 'cancelado';
    if p.max_rewards is null or given < p.max_rewards then
      insert into referral_rewards (client_id, referral_id, beneficiary, contact_id, description, value, expires_on)
      values (r.client_id, r.id, 'indicador', ref.contact_id,
        public.referral_reward_text(p.reward_type, p.reward_value, p.reward_offering_id, p.reward_description),
        case when p.reward_type in ('desconto_valor', 'credito', 'pontos') then p.reward_value end,
        case when p.reward_valid_days is not null then (now() at time zone 'America/Sao_Paulo')::date + p.reward_valid_days end);
    end if;
  end if;
  return new;
end $$;
create trigger appointments_referrals after insert or update of status on public.appointments
  for each row execute function public.referrals_on_appointment();
revoke execute on function public.referrals_on_appointment() from public, anon, authenticated;

-- Números por indicador (indicações criadas no período).
create or replace function public.referral_stats(target uuid, date_from timestamptz, date_to timestamptz)
returns table (referrer_id uuid, contact_id uuid, name text, code text, program text, referrals bigint, scheduled bigint, attended bigint,
               conversion numeric, rewards_released bigint, rewards_redeemed bigint)
language sql stable set search_path = public as $$
  select f.id, f.contact_id, coalesce(c.name, 'Contato'), f.code, p.name,
    count(r.id) filter (where r.status <> 'invalida'),
    count(r.id) filter (where r.status in ('agendou', 'compareceu')),
    count(r.id) filter (where r.status = 'compareceu'),
    case when count(r.id) filter (where r.status <> 'invalida') > 0
      then round(count(r.id) filter (where r.status = 'compareceu')::numeric / count(r.id) filter (where r.status <> 'invalida'), 4) end,
    (select count(*) from referral_rewards w join referrals x on x.id = w.referral_id where x.referrer_id = f.id and w.beneficiary = 'indicador' and w.created_at >= date_from and w.created_at < date_to),
    (select count(*) from referral_rewards w join referrals x on x.id = w.referral_id where x.referrer_id = f.id and w.beneficiary = 'indicador' and w.status = 'resgatado' and w.created_at >= date_from and w.created_at < date_to)
  from referrers f
  join contacts c on c.id = f.contact_id
  join referral_programs p on p.id = f.program_id
  left join referrals r on r.referrer_id = f.id and r.created_at >= date_from and r.created_at < date_to
  where f.client_id = target
  group by f.id, f.contact_id, c.name, f.code, p.name
  order by 8 desc, 6 desc;
$$;

-- Resumo do programa e mês a mês (com "referrer", só as de uma pessoa).
create or replace function public.referral_summary(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  with r as (select * from referrals where client_id = target and created_at >= date_from and created_at < date_to)
  select jsonb_build_object(
    'referrers', (select count(*) from referrers where client_id = target and active),
    'referrals', (select count(*) from r where status <> 'invalida'),
    'scheduled', (select count(*) from r where status in ('agendou', 'compareceu')),
    'attended', (select count(*) from r where status = 'compareceu'),
    'conversion', (select case when count(*) filter (where status <> 'invalida') > 0 then round(count(*) filter (where status = 'compareceu')::numeric / count(*) filter (where status <> 'invalida'), 4) end from r),
    'rewards_to_deliver', (select count(*) from referral_rewards where client_id = target and status = 'liberado'),
    'rewards_released', (select count(*) from referral_rewards where client_id = target and beneficiary = 'indicador' and created_at >= date_from and created_at < date_to)
  );
$$;

create or replace function public.referral_monthly(target uuid, date_from timestamptz, date_to timestamptz, referrer uuid default null)
returns table (month text, referrals bigint, attended bigint)
language sql stable set search_path = public as $$
  with months as (
    select to_char(m, 'YYYY-MM') as month
    from generate_series(date_trunc('month', date_from at time zone 'America/Sao_Paulo'),
                         date_trunc('month', (date_to - interval '1 second') at time zone 'America/Sao_Paulo'), interval '1 month') m
  ),
  r as (select * from referrals where client_id = target and status <> 'invalida' and (referrer is null or referrer_id = referrer))
  select m.month,
    (select count(*) from r where to_char(r.created_at at time zone 'America/Sao_Paulo', 'YYYY-MM') = m.month),
    (select count(*) from r where r.converted_at is not null and to_char(r.converted_at at time zone 'America/Sao_Paulo', 'YYYY-MM') = m.month)
  from months m order by m.month;
$$;

-- ============ Criador de artes e Legendas ============
create table public.content_arts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  title text not null,
  prompt text,
  placements text[] not null default '{}',
  template text not null default 'foto',
  content jsonb not null default '{}',
  captions jsonb not null default '{}',
  hashtags text[] not null default '{}',
  made_by_ai boolean not null default false,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_by_name text,
  updated_at timestamptz not null default now()
);
create index content_arts_client_idx on public.content_arts (client_id, created_at desc);

create table public.content_copies (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  objective text not null,
  channel text not null,
  title text,
  body text not null,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index content_copies_client_idx on public.content_copies (client_id, created_at desc);

-- Lembretes e campanhas com imagem (a arte) na fila do Radar.
alter table public.crm_tasks add column if not exists media_url text;

-- ============ Regras de acesso ============
alter table public.referral_programs enable row level security;
alter table public.referrers enable row level security;
alter table public.referrals enable row level security;
alter table public.referral_rewards enable row level security;
alter table public.content_arts enable row level security;
alter table public.content_copies enable row level security;
do $$
declare t text;
begin
  foreach t in array array['referral_programs', 'referrers', 'referrals', 'referral_rewards', 'content_arts', 'content_copies'] loop
    execute format('create policy "ver" on public.%I for select using (public.has_perm(client_id, ''campanhas''))', t);
    execute format('create policy "alterar" on public.%I for all using (public.has_perm(client_id, ''campanhas'')) with check (public.has_perm(client_id, ''campanhas''))', t);
  end loop;
end $$;
select public.add_tenant_keys();

-- Fotos das artes: pasta pública artes/<empresa>/..., quem tem "campanhas" envia e apaga.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('artes', 'artes', true, 8388608, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
create policy "artes: enviar" on storage.objects for insert to authenticated
  with check (bucket_id = 'artes' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'campanhas'));
create policy "artes: apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'artes' and public.has_perm(public.try_uuid(split_part(name, '/', 1)), 'campanhas'));
