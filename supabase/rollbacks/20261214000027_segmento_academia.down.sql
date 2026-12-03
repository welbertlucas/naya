-- Rollback do segmento único: volta o padrão antigo. Os segmentos anteriores de cada empresa não voltam (não ficaram guardados); ajuste à mão se precisar.
alter table public.clients alter column segment set default 'outro';
