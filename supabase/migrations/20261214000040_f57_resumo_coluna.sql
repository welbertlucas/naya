-- F57 (3), passo B: a coluna conversations.summary deixa de ser legível direto pela API para quem está logado (e para visitante).
-- Todas as outras colunas continuam como antes (a política "ver" por empresa não muda: as contagens do painel e as telas seguem iguais).
-- Quem pode ler o resumo usa public.conversation_summaries (passo A, 20261214000039), que exige a permissão "conversas".
-- O servidor (service_role) continua lendo e gravando tudo. Gravar o resumo (update) não depende de SELECT na coluna.
--
-- ORDEM EM PRODUÇÃO: aplicar só DEPOIS de publicado o código que lê o resumo pela função (senão a tela de Conversas, que pedia
-- summary direto, quebra até a publicação).
-- Atenção para o futuro: com privilégio por coluna, uma coluna NOVA em conversations não fica legível para authenticated sozinha:
-- é preciso um "grant select (coluna) on public.conversations to authenticated" na mesma migração (o teste f57-resumo-conversa.test.ts acusa).
-- Rollback (testado): supabase/rollbacks/20261214000040_f57_resumo_coluna.down.sql

revoke select on public.conversations from anon, authenticated;
do $f57$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'conversations' and column_name <> 'summary';
  execute format('grant select (%s) on public.conversations to authenticated', cols);
end
$f57$;
