-- F57 (3), passo A: leitura protegida do resumo da conversa (conversations.summary, o texto que a IA escreve ao passar a conversa para a equipe).
--
-- O resumo é conteúdo da conversa, então segue a regra das mensagens: só quem tem a permissão "conversas" (e a equipe Naya).
-- Passo A (esta migração): a função abaixo devolve os resumos para quem pode; a tela de Conversas e a exportação passam a usá-la.
-- Passo B (20261214000040): a coluna summary deixa de ser legível direto pela API (privilégio de coluna). Em produção o B só entra
-- depois que o código que usa esta função estiver publicado; antes disso, a tela de Conversas ainda pede summary direto.
--
-- SECURITY DEFINER porque, depois do passo B, quem chama não lê mais a coluna. Ela se protege sozinha: empresa vem por parâmetro e é
-- checada com has_perm (membro com "conversas" ou equipe Naya); o filtro por client_id vem antes de tudo; anon não executa.

create function public.conversation_summaries(target uuid, ids uuid[])
returns table (conversation_id uuid, summary text)
language sql stable security definer set search_path = public as $$
  select c.id, c.summary
  from conversations c
  where public.has_perm(target, 'conversas')
    and c.client_id = target
    and c.id = any (ids)
    and c.summary is not null;
$$;
revoke all on function public.conversation_summaries(uuid, uuid[]) from public, anon;
grant execute on function public.conversation_summaries(uuid, uuid[]) to authenticated, service_role;
