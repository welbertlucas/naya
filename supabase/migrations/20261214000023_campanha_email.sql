-- M1 (docs/DESENHO_RADAR_CAMPANHAS.md): Campanhas ganha o canal e-mail. A campanha de e-mail usa o MESMO motor do E-mail Marketing (remetente, descadastro, silêncio, teto diário,
-- frequência): ao disparar, a campanha cria uma máquina de e-mail de uso único, ligada a ela por automations.campaign_id, que as telas de Máquinas não mostram.
--   campaigns.email_template_id: o template do e-mail da campanha (campaigns.channel já existe: 'whatsapp' hoje em todas; passa a aceitar só 'whatsapp' e 'email').
--   automations.campaign_id: só máquinas de e-mail marketing; apagar a campanha apaga essa máquina (campanha só se apaga em rascunho, que ainda não tem máquina).
--   O limite de 20 máquinas de e-mail ligadas por empresa não conta as máquinas de campanha (uma campanha enviada fica ligada até o fim das suas execuções).
-- Rollback: supabase/rollbacks/20261214000023_campanha_email.down.sql

alter table public.campaigns add column email_template_id uuid references public.email_templates (id);
alter table public.campaigns add constraint campaigns_channel_check check (channel in ('whatsapp', 'email'));

alter table public.automations add column campaign_id uuid references public.campaigns (id) on delete cascade;
alter table public.automations add constraint automations_campaign_check check (campaign_id is null or kind = 'email_marketing');
create index automations_campaign_idx on public.automations (campaign_id) where campaign_id is not null;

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
  -- M1: a máquina que uma campanha de e-mail cria (campaign_id) é de uso único e não conta no limite das ligadas.
  if new.active and (tg_op = 'INSERT' or not old.active) and new.campaign_id is null then
    perform pg_advisory_xact_lock(hashtext('email_marketing:' || new.client_id::text));
    select count(*) into ligadas from automations
      where client_id = new.client_id and kind = 'email_marketing' and active and archived_at is null and campaign_id is null and id <> new.id;
    if ligadas >= 20 then
      raise exception 'Limite de 20 máquinas de e-mail ligadas por empresa. Desligue ou arquive uma antes.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

-- As ligações novas ganham a conferência do client_id (o teste de isolamento falha se esquecer).
select public.add_tenant_keys();
