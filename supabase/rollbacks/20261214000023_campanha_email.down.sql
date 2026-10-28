-- Rollback da 20261214000023: tira o canal e-mail das campanhas e a ligação campanha-máquina. Reverter o código primeiro: ele lê campaigns.email_template_id e automations.campaign_id.
-- As máquinas que campanhas de e-mail já criaram NÃO são apagadas: viram máquinas de e-mail comuns, de uso único, com o nome "Campanha: ..." (guardam o histórico dos envios).
-- Campanhas já disparadas por e-mail ficam com channel = 'email' no histórico (o check do canal sai).

create or replace function public.automations_validate_email_marketing()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
  ligadas int;
begin
  if new.kind <> 'email_marketing' then
    return new;
  end if;
  if new.active and new.archived_at is not null then
    raise exception 'Uma máquina arquivada não pode ficar ligada. Restaure antes.';
  end if;
  select active, archived_at into t from email_templates where id = new.email_template_id and client_id = new.client_id;
  if not found then
    raise exception 'Template de e-mail não encontrado.';
  end if;
  -- Template desativado: não pode ser escolhido nem ligado (novos usos). Máquina já ligada segue; os envios dela pulam.
  if (tg_op = 'INSERT' or new.email_template_id is distinct from old.email_template_id or (new.active and not old.active))
     and (not t.active or t.archived_at is not null) then
    raise exception 'O template escolhido está desativado. Escolha outro ou reative-o.';
  end if;
  if new.active and (tg_op = 'INSERT' or not old.active) then
    perform pg_advisory_xact_lock(hashtext('email_marketing:' || new.client_id::text));
    select count(*) into ligadas from automations
      where client_id = new.client_id and kind = 'email_marketing' and active and archived_at is null and id <> new.id;
    if ligadas >= 20 then
      raise exception 'Limite de 20 máquinas de e-mail ligadas por empresa. Desligue ou arquive uma antes.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

alter table public.automations drop constraint automations_campaign_check;
drop index public.automations_campaign_idx;
alter table public.automations drop column campaign_id;  -- leva junto a chave composta de empresa criada pelo add_tenant_keys

alter table public.campaigns drop constraint campaigns_channel_check;
alter table public.campaigns drop column email_template_id;
