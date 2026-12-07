-- Desfaz 20261214000040_f57_resumo_coluna.sql: volta o SELECT da tabela inteira (todas as colunas) para anon e authenticated.
do $f57$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ') into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'conversations' and column_name <> 'summary';
  execute format('revoke select (%s) on public.conversations from authenticated', cols);
end
$f57$;
grant select on public.conversations to anon, authenticated;
