-- Horário concorrido na página pública de agendamento (etapa 6 do plano): quantos agendamentos reais
-- caíram em cada dia da semana/hora nos últimos meses. Número real, não "gente reservando agora" inventado.
create or replace function public.booking_demand(target uuid, date_from timestamptz, date_to timestamptz)
returns table (dow int, hour int, bookings bigint)
language sql stable set search_path = public as $$
  select extract(dow from starts_at at time zone 'America/Sao_Paulo')::int,
         extract(hour from starts_at at time zone 'America/Sao_Paulo')::int,
         count(*)
  from appointments
  where client_id = target and status <> 'cancelado' and starts_at >= date_from and starts_at < date_to
  group by 1, 2;
$$;
