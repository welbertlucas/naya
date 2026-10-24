-- Rollback: devolve as duas funções ao corpo anterior (uma perm_clients por permissão).
create or replace function private.agenda_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select f.c from (
    select perm_clients('agenda') as c union select perm_clients('radar') union select perm_clients('clientes')
    union select perm_clients('campanhas') union select perm_clients('relatorios')
  ) f where module_allowed(f.c, 'agenda')
$$;

create or replace function private.agenda_leitura_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select c from perm_clients('agenda') c where module_allowed(c, 'agenda')
$$;
