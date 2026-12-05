-- Naya só para academias (decisão do dono, 03/12/2026): estúdios de pilates, funcional e crossfit contam como academia.
--   clients.segment continua existindo (as funções do painel e da Prova do Cérebro leem a coluna), mas passa a nascer como 'academia'.
--   As empresas que já existem passam a ser 'academia'. Segundo o dono, não há empresa real de outro segmento; as de teste e a de exemplo mudam junto.
--   brain_exams.segment fica como está: é o registro de rodadas já feitas.
-- Rollback: supabase/rollbacks/20261214000027_segmento_academia.down.sql

alter table public.clients alter column segment set default 'academia';
update public.clients set segment = 'academia' where segment is distinct from 'academia';
