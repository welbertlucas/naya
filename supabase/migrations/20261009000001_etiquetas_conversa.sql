-- Etiquetas direto na conversa: quem atende conversas marca o contato (as mesmas etiquetas do Radar e das Campanhas),
-- mesmo sem acesso ao cadastro completo de contatos. E quem cuida da Satisfação registra a resposta ao NPS.

create or replace function public.set_contact_tags(contact uuid, new_tags text[])
returns text[] language plpgsql security definer set search_path = public as $$
declare owner uuid; clean text[];
begin
  select client_id into owner from contacts where id = contact;
  if owner is null or not (public.has_perm(owner, 'conversas') or public.has_perm(owner, 'clientes')) then
    raise exception 'sem acesso a este contato' using errcode = '42501';
  end if;
  select coalesce(array_agg(t order by t), '{}') into clean from (
    select distinct left(lower(trim(x)), 30) as t from unnest(coalesce(new_tags, '{}')) x where length(trim(x)) > 0 limit 20
  ) s;
  update contacts set tags = clean where id = contact;
  return clean;
end $$;
revoke execute on function public.set_contact_tags(uuid, text[]) from public, anon;
grant execute on function public.set_contact_tags(uuid, text[]) to authenticated;

create policy "responder pesquisa" on public.nps_responses for update
  using (public.has_perm(client_id, 'nps')) with check (public.has_perm(client_id, 'nps'));
