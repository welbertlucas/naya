-- Desfaz 20261214000042: o conector volta a importar o espelho só na rodada diária.
alter table public.evo_connectors
  drop column if exists mirror_tick_at,
  drop column if exists mirror_loaded;
