-- Primeiro contato do cliente (pedido do dono, 28/10/2026): a Naya registra, UMA vez, quando o contato escreveu pela primeira vez (data e canal) e nunca pede de novo.
--   contacts.first_contact_at: o horário da primeira mensagem que o contato mandou (author 'contato', direction 'in'); nulo = nunca escreveu (cadastrado pela equipe, por importação ou pelo EVO).
--   contacts.first_contact_channel: o tipo do canal em que foi (whatsapp, whatsapp_gateway, instagram...).
-- Quem grava é um gatilho em messages (vale para todo caminho de entrada: núcleo, gateway, importações de histórico), só quando o campo ainda está vazio: a primeira vez fica, a segunda não muda nada.
-- O registro vale como a permissão para a Naya falar com o contato por conta própria (a máquina "Ativos sem passagem do EVO" só manda a quem já tem o primeiro contato); quem pedir para sair continua saindo (opted_out_at).
-- Retroativo: os contatos que já escreveram ganham a data da primeira mensagem que já está no histórico.
-- Rollback: supabase/rollbacks/20261214000026_primeiro_contato.down.sql

alter table public.contacts add column first_contact_at timestamptz;
alter table public.contacts add column first_contact_channel text;

create or replace function public.messages_first_contact()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.direction = 'in' and new.author = 'contato' then
    update contacts c set first_contact_at = new.created_at, first_contact_channel = ch.kind
      from conversations v, channels ch
      where v.id = new.conversation_id and ch.id = new.channel_id and c.id = v.contact_id and c.first_contact_at is null;
  end if;
  return new;
end $$;
create trigger messages_first_contact after insert on public.messages
  for each row execute function public.messages_first_contact();
revoke execute on function public.messages_first_contact() from public, anon, authenticated;

update public.contacts c set first_contact_at = f.at, first_contact_channel = f.kind
from (
  select distinct on (v.contact_id) v.contact_id, m.created_at as at, ch.kind
  from public.messages m
  join public.conversations v on v.id = m.conversation_id
  join public.channels ch on ch.id = m.channel_id
  where m.direction = 'in' and m.author = 'contato'
  order by v.contact_id, m.created_at asc, m.id asc
) f
where c.id = f.contact_id and c.first_contact_at is null;
