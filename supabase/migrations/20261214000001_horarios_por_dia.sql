-- Horários por dia da semana, janela de agendamento e datas especiais (feriados). SÓ ADITIVA: duas tabelas novas.
-- Nada existente muda. Sem linha nenhuma nestas tabelas, a empresa continua com o horário único de client_settings
-- (booking_days/booking_open/booking_close), exatamente como hoje.
--
-- Duas camadas por dia:
--   funcionamento (open_time/close_time): quando a empresa está aberta. client_settings guarda o resumo disso
--     (dias abertos e o menor/maior horário), que os lembretes, as confirmações e o relatório "fora do horário" seguem lendo.
--   janela de agendamento (book_from/book_until): quando se aceita marcar horário. Vazia = igual ao funcionamento.
--     Ex.: a academia abre 05:00-23:00, mas só agenda avaliação das 08:00 às 20:00.

create table public.business_hours (
  client_id uuid not null references public.clients (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6), -- 0 = domingo, como extract(dow ...) e client_settings.booking_days
  is_open boolean not null default true,
  open_time time not null default '09:00',
  close_time time not null default '18:00',
  book_from time,
  book_until time,
  updated_at timestamptz not null default now(),
  primary key (client_id, weekday),
  constraint business_hours_funcionamento check (close_time > open_time),
  constraint business_hours_janela_par check ((book_from is null) = (book_until is null)),
  constraint business_hours_janela_dentro check (book_from is null or (book_until > book_from and book_from >= open_time and book_until <= close_time))
);

-- Datas que fogem da semana: fechado (feriado, recesso) ou horário especial (véspera de feriado, sábado de evento).
create table public.business_exceptions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  day date not null,
  kind text not null check (kind in ('fechado', 'horario_especial')),
  label text check (char_length(label) <= 80),
  open_time time,
  close_time time,
  book_from time,
  book_until time,
  created_at timestamptz not null default now(),
  constraint business_exceptions_um_por_dia unique (client_id, day),
  constraint business_exceptions_especial_com_horario check (kind = 'fechado' or (open_time is not null and close_time is not null and close_time > open_time)),
  constraint business_exceptions_janela_par check ((book_from is null) = (book_until is null)),
  constraint business_exceptions_janela_dentro check (book_from is null or (open_time is not null and close_time is not null and book_until > book_from and book_from >= open_time and book_until <= close_time))
);
create index business_exceptions_day_idx on public.business_exceptions (client_id, day);

alter table public.business_hours enable row level security;
alter table public.business_exceptions enable row level security;
create policy "horários: ver" on public.business_hours for select using (public.can_access(client_id));
create policy "horários: editar" on public.business_hours for all using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));
create policy "datas especiais: ver" on public.business_exceptions for select using (public.can_access(client_id));
create policy "datas especiais: editar" on public.business_exceptions for all using (public.has_perm(client_id, 'configuracoes')) with check (public.has_perm(client_id, 'configuracoes'));
