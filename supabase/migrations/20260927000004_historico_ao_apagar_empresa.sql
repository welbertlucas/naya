-- Ao apagar a empresa inteira, não há histórico para registrar (o histórico também é apagado).
create or replace function public.brain_items_track()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if exists (select 1 from clients where id = old.client_id) then
      insert into brain_history (client_id, item_id, action, before, user_id) values (old.client_id, null, 'apagou', to_jsonb(old), auth.uid());
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and new.answer is not distinct from old.answer and new.question is not distinct from old.question then
    return new;
  end if;
  insert into brain_history (client_id, item_id, action, before, after, user_id)
  values (new.client_id, new.id, case when tg_op = 'INSERT' then 'criou' else 'alterou' end, case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new), auth.uid());
  delete from brain_chunks where item_id = new.id;
  if length(trim(new.answer)) > 0 and new.approved then
    insert into brain_chunks (client_id, item_id, content) values (new.client_id, new.id, coalesce(new.question || ': ', '') || new.answer);
  end if;
  return new;
end $$;
revoke execute on function public.brain_items_track() from public, anon, authenticated;
