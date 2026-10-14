-- F21: limite GLOBAL de envio de e-mail. A chave do Resend é única da Naya (Free: 100/dia e 3.000/mês para a plataforma toda),
-- então o teto por empresa (500/dia) não protege a conta. Contadores por período em UTC (o Resend zera à meia-noite UTC):
-- 'd:AAAA-MM-DD' e 'm:AAAA-MM'. A reserva é atômica (uma trava transacional serializa os envios), então dois envios simultâneos
-- nunca passam do teto. Só service_role (RLS ligada e nenhuma policy).
create table if not exists public.email_quota_usage (
  period text primary key check (period ~ '^(d:\d{4}-\d{2}-\d{2}|m:\d{4}-\d{2})$'),
  used int not null default 0 check (used >= 0),
  updated_at timestamptz not null default now()
);
alter table public.email_quota_usage enable row level security;

-- Reserva 1 envio. Devolve ok=false (sem gastar nada) se o dia OU o mês já chegou ao teto informado.
-- "warn" = depois desta reserva o dia ou o mês passou de p_warn_pct % do teto (o aviso).
create or replace function public.reserve_email_quota(p_daily_limit int, p_monthly_limit int, p_warn_pct int default 80)
returns table (ok boolean, scope text, daily_used int, monthly_used int, warn boolean)
language plpgsql security definer set search_path = public as $$
declare
  v_d text := 'd:' || to_char(now() at time zone 'utc', 'YYYY-MM-DD');
  v_m text := 'm:' || to_char(now() at time zone 'utc', 'YYYY-MM');
  d int; m int;
begin
  perform pg_advisory_xact_lock(hashtext('naya_email_quota'));
  select coalesce(max(used) filter (where period = v_d), 0), coalesce(max(used) filter (where period = v_m), 0)
    into d, m from email_quota_usage where period in (v_d, v_m);
  if d >= p_daily_limit then return query select false, 'daily'::text, d, m, true; return; end if;
  if m >= p_monthly_limit then return query select false, 'monthly'::text, d, m, true; return; end if;
  insert into email_quota_usage (period, used) values (v_d, 1), (v_m, 1)
    on conflict (period) do update set used = email_quota_usage.used + 1, updated_at = now();
  d := d + 1; m := m + 1;
  return query select true, null::text, d, m, (d * 100 >= p_daily_limit * p_warn_pct) or (m * 100 >= p_monthly_limit * p_warn_pct);
end $$;

-- Devolve a reserva de um envio que o Resend NÃO aceitou (erro). Nunca fica abaixo de zero.
create or replace function public.release_email_quota()
returns void language sql security definer set search_path = public as $$
  update email_quota_usage set used = greatest(used - 1, 0), updated_at = now()
   where period in ('d:' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'), 'm:' || to_char(now() at time zone 'utc', 'YYYY-MM'));
$$;

revoke execute on function public.reserve_email_quota(int, int, int) from public, anon, authenticated;
revoke execute on function public.release_email_quota() from public, anon, authenticated;
grant execute on function public.reserve_email_quota(int, int, int) to service_role;
grant execute on function public.release_email_quota() to service_role;
