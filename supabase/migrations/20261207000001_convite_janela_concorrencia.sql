-- Janela de 30 dias entre convites de pesquisa, garantida no banco (corrida entre a checagem do app e o insert).
-- O app (src/lib/invite-window.ts) continua conferindo antes, para dar a mensagem certa; este gatilho é a garantia
-- quando duas operações (manual, audiência, automático) tentam convidar o MESMO contato ao mesmo tempo.
--
-- Como funciona (BEFORE INSERT em nps_invites e survey_invites):
--  1. Só vale para convite com contato e criado agora (created_at nas últimas 24 h ou no futuro). Inserts históricos
--     (seed de demonstração, importações) passam intactos.
--  2. Pega pg_advisory_xact_lock(empresa + contato): a MESMA chave nas duas tabelas, então NPS e pesquisa
--     personalizada concorrem entre si. A trava solta sozinha no fim da transação.
--  3. Com a trava, procura convite do mesmo contato e empresa nos 30 dias anteriores, nas duas tabelas. Existindo,
--     devolve NULL: o insert é descartado SEM erro (quem chamou vê zero linhas inseridas). Senão, devolve NEW.
-- SECURITY DEFINER com search_path fixo (pg_catalog primeiro, pg_temp por último, e tabelas qualificadas com public.:
-- objetos temporários não sombreiam nada): a consulta enxerga as duas tabelas inteiras (a RLS esconderia survey_invites
-- de quem só tem a permissão 'conversas'). A função só devolve NEW ou NULL; não expõe nenhum dado.
-- Convites já gravados NÃO são alterados. Idempotente.

create index if not exists nps_invites_contact_recent_idx on public.nps_invites (client_id, contact_id, created_at desc) where contact_id is not null;
create index if not exists survey_invites_contact_recent_idx on public.survey_invites (client_id, contact_id, created_at desc) where contact_id is not null;

create or replace function public.invite_window_guard()
returns trigger language plpgsql security definer set search_path = pg_catalog, public, pg_temp as $$
begin
  if new.contact_id is null or new.created_at < now() - interval '1 day' then return new; end if;
  perform pg_advisory_xact_lock(hashtext('convite_pesquisa:' || new.client_id::text || ':' || new.contact_id::text));
  if exists (select 1 from public.nps_invites where client_id = new.client_id and contact_id = new.contact_id and created_at >= new.created_at - interval '30 days')
     or exists (select 1 from public.survey_invites where client_id = new.client_id and contact_id = new.contact_id and created_at >= new.created_at - interval '30 days') then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists nps_invites_window on public.nps_invites;
create trigger nps_invites_window before insert on public.nps_invites for each row execute function public.invite_window_guard();
drop trigger if exists survey_invites_window on public.survey_invites;
create trigger survey_invites_window before insert on public.survey_invites for each row execute function public.invite_window_guard();

-- Gatilho: o app nunca chama (mesmo padrão do F03).
revoke execute on function public.invite_window_guard() from public, anon, authenticated;
grant execute on function public.invite_window_guard() to service_role;
