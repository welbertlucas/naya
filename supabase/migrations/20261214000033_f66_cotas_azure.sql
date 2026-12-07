-- F66: uso de voz e tradução (Azure, pago pela Naya) somado no banco, do mês corrente (UTC, como o código fazia).
-- Antes o servidor buscava as linhas e somava no código; a busca devolve no máximo 1.000 linhas, então a soma ficava menor que a real
-- e o teto mensal podia estourar sem aviso. Com "target", soma só aquela empresa (teto por empresa); sem ele, soma todas (teto geral).
-- Só o servidor chama (service_role): empresa nenhuma lê o uso das outras por aqui.
create or replace function public.azure_usage_month(target uuid default null)
returns table (speech_chars bigint, listen_ms bigint, translation_chars bigint)
language sql
stable
security invoker
set search_path = public
as $$
  with m as (select (date_trunc('month', now() at time zone 'utc') at time zone 'utc') as start)
  select
    (select coalesce(sum(s.chars), 0) from speech_usage s, m where s.created_at >= m.start and (target is null or s.client_id = target))::bigint,
    (select coalesce(sum(s.audio_ms), 0) from speech_usage s, m where s.created_at >= m.start and (target is null or s.client_id = target))::bigint,
    (select coalesce(sum(t.chars), 0) from translation_usage t, m where t.created_at >= m.start and (target is null or t.client_id = target))::bigint;
$$;

revoke all on function public.azure_usage_month(uuid) from public, anon, authenticated;
grant execute on function public.azure_usage_month(uuid) to service_role;

-- A soma por empresa usa este índice (a tradução já tinha o dela).
create index if not exists speech_usage_client_idx on public.speech_usage (client_id, created_at desc);
