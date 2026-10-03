-- Gestão de etiquetas dos contatos (menu Contatos → Etiquetas): contar, renomear (renomear para um nome que já existe junta as
-- duas) e apagar a etiqueta de todos os contatos da empresa de uma vez. As etiquetas continuam sendo a lista contacts.tags (as
-- mesmas do Radar, das Campanhas, das conversas e dos filtros das Máquinas): nenhuma tabela nova, só estas três funções.
-- Todas conferem a permissão 'clientes' da empresa (security definer só para ler/gravar em lote; a checagem é o primeiro passo).

create or replace function public.contact_tag_counts(target uuid)
returns table (tag text, n bigint) language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm(target, 'clientes') then raise exception 'sem acesso aos contatos' using errcode = '42501'; end if;
  return query select t, count(*) from contacts c, unnest(c.tags) t where c.client_id = target group by t order by count(*) desc, t;
end $$;

create or replace function public.rename_contact_tag(target uuid, old_tag text, new_tag text)
returns int language plpgsql security definer set search_path = public as $$
declare clean text := left(lower(trim(coalesce(new_tag, ''))), 30); changed int;
begin
  if not public.has_perm(target, 'clientes') then raise exception 'sem acesso aos contatos' using errcode = '42501'; end if;
  if length(clean) = 0 then raise exception 'Escreva o novo nome da etiqueta.' using errcode = 'P0001'; end if;
  update contacts set tags = (select coalesce(array_agg(distinct x order by x), '{}') from unnest(array_replace(tags, old_tag, clean)) x)
    where client_id = target and old_tag = any(tags);
  get diagnostics changed = row_count;
  return changed;
end $$;

create or replace function public.delete_contact_tag(target uuid, old_tag text)
returns int language plpgsql security definer set search_path = public as $$
declare changed int;
begin
  if not public.has_perm(target, 'clientes') then raise exception 'sem acesso aos contatos' using errcode = '42501'; end if;
  update contacts set tags = array_remove(tags, old_tag) where client_id = target and old_tag = any(tags);
  get diagnostics changed = row_count;
  return changed;
end $$;

revoke execute on function public.contact_tag_counts(uuid), public.rename_contact_tag(uuid, text, text), public.delete_contact_tag(uuid, text) from public, anon;
grant execute on function public.contact_tag_counts(uuid), public.rename_contact_tag(uuid, text, text), public.delete_contact_tag(uuid, text) to authenticated;
