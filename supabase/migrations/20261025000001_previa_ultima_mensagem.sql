-- Prévia da última mensagem de cada conversa, para a lista de Conversas ficar mais parecida com o WhatsApp Web
-- (nome + hora em cima, prévia da mensagem embaixo). Só leitura: não mexe em nada do envio de mensagens.
create or replace function public.conversation_previews(ids uuid[])
returns table (conversation_id uuid, preview text, is_out boolean)
language sql stable set search_path = public as $$
  select distinct on (m.conversation_id)
    m.conversation_id,
    case
      when m.kind = 'audio' then '🎤 Áudio'
      when m.kind = 'imagem' then '🖼️ Imagem'
      when m.kind = 'arquivo' then '📎 Arquivo'
      else regexp_replace(m.body, '^\*[^*\n]{1,80}:\*\n', '')
    end,
    m.direction = 'out'
  from messages m
  where m.conversation_id = any(ids) and m.author <> 'sistema'
  order by m.conversation_id, m.created_at desc, m.id desc;
$$;
