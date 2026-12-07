-- F47 (fatia 2): aviso por e-mail quando o WhatsApp por QR Code cai e fica mais de 10 minutos fora.
-- gateway_instances ganha "desde quando caiu" (down_since) e "quando o aviso saiu" (down_alert_at); um gatilho cuida das duas:
--   * conectado -> qualquer outro estado: marca down_since (se ainda não marcado). aguardando_qr e erro depois da queda NÃO zeram a contagem;
--   * qualquer estado -> conectado: limpa as duas (a próxima queda gera um aviso novo);
--   * número que nunca conectou não tem down_since, então não gera aviso.
-- O worker (src/lib/gateway/down-alert.ts) reivindica down_alert_at com troca condicional antes de mandar: um aviso por queda.
-- members ganha a opção "recebe aviso de WhatsApp desconectado", marcada em Configurações > Usuários. Os donos atuais já começam marcados.
-- REVERSÃO: drop trigger gateway_down_track on public.gateway_instances; drop function public.gateway_down_track();
--           alter table public.gateway_instances drop column down_since, drop column down_alert_at;
--           alter table public.members drop column gateway_alert;

alter table public.gateway_instances
  add column down_since timestamptz,
  add column down_alert_at timestamptz;

create or replace function public.gateway_down_track() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'conectado' then
      new.down_since := null;
      new.down_alert_at := null;
    elsif old.status = 'conectado' and new.down_since is null then
      new.down_since := now();
    end if;
  end if;
  return new;
end $$;
revoke all on function public.gateway_down_track() from public, anon, authenticated;

create trigger gateway_down_track before update on public.gateway_instances
  for each row execute function public.gateway_down_track();

-- Só as instâncias caídas entram na busca do worker.
create index gateway_instances_down_idx on public.gateway_instances (down_since) where down_since is not null and down_alert_at is null;

alter table public.members add column gateway_alert boolean not null default false;

-- Donos atuais recebem o aviso desde já (quem não quiser desmarca em Usuários). O gatilho guard_owner_members só olha troca de perfil,
-- empresa ou usuário, então esta atualização passa.
update public.members m set gateway_alert = true
  from public.roles r where r.id = m.role_id and r.client_id = m.client_id and r.is_owner;
