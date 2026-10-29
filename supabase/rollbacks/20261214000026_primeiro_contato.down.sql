-- Rollback do registro de primeiro contato: remove o gatilho e as duas colunas. Nada mais depende delas no banco; reverter o código antes (a máquina "Ativos sem passagem" lê first_contact_at).
drop trigger if exists messages_first_contact on public.messages;
drop function if exists public.messages_first_contact();
alter table public.contacts drop column first_contact_channel;
alter table public.contacts drop column first_contact_at;
