-- Conector EVO: carga inicial do espelho de madrugada (decisão do dono, 08/12/2026). Enquanto a primeira volta completa da lista de
-- alunos não termina, o worker continua a importação das 2h30 às 5h, a cada passagem, com teto de 30 consultas no dia (10 ficam
-- reservadas para a rodada das 4h). Quando a lista acaba, mirror_loaded vira true e o conector volta ao ritmo normal (10 por dia).
-- mirror_tick_at é a reserva das passagens da carga (separada de last_attempt_at, que conta as tentativas da rodada diária).
-- Só o servidor grava: a tabela continua só com a política de leitura para a equipe da empresa.
alter table public.evo_connectors
  add column if not exists mirror_loaded boolean not null default false,
  add column if not exists mirror_tick_at timestamptz;
