-- Desfaz 20261214000041_evo_horario_4h.sql: o padrão volta a 7h (os conectores já gravados não mudam).
alter table public.evo_connectors alter column run_hour set default 7;
