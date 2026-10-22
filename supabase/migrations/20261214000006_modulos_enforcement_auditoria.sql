-- Módulos por empresa, passo 8 (banco): a troca do modo da regra (off, shadow, on) vira evento no histórico, qualquer que seja o caminho da escrita.
--
-- Hoje só client_modules é auditado (ligar, desligar, vencimento). Trocar clients.module_enforcement muda o que a empresa vê, então precisa
-- deixar rastro: quem trocou, de qual modo para qual. O gatilho é igual ao de client_modules_audit: SECURITY DEFINER, só service_role executa,
-- e a escrita do histórico continua só pelo servidor (nenhum papel do app tem INSERT em client_module_events).
-- Não muda nenhum dado nem o comportamento de nenhum modo.

alter table public.client_module_events drop constraint client_module_events_action_check;
alter table public.client_module_events add constraint client_module_events_action_check
  check (action in ('disabled', 'enabled', 'validity_changed', 'shadow_block', 'reconciled', 'enforcement_changed'));

create or replace function public.clients_enforcement_audit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.module_enforcement is distinct from new.module_enforcement then
    -- module_key '*' = vale para a empresa inteira (a regra não é de um módulo só).
    insert into client_module_events (client_id, module_key, action, by_user, summary)
      values (new.id, '*', 'enforcement_changed', auth.uid(), jsonb_build_object('from', old.module_enforcement, 'to', new.module_enforcement));
  end if;
  return null;
end;
$$;

drop trigger if exists clients_enforcement_audit on public.clients;
create trigger clients_enforcement_audit after update of module_enforcement on public.clients
  for each row execute function public.clients_enforcement_audit();

revoke execute on function public.clients_enforcement_audit() from public, anon, authenticated;
grant execute on function public.clients_enforcement_audit() to service_role;
