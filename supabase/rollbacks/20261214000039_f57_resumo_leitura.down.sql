-- Desfaz 20261214000039_f57_resumo_leitura.sql (desfazer antes o 20261214000040, senão ninguém logado lê o resumo).
drop function if exists public.conversation_summaries(uuid, uuid[]);
