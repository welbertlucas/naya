-- "Marcar como não lida": a equipe marca uma conversa para voltar a ela depois. null = lida (padrão).
-- Só uma coluna: a regra de acesso "alterar" de conversations (perfil com a permissão "conversas") já vale para ela.
alter table public.conversations add column if not exists unread_at timestamptz;
