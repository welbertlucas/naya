-- Correções dos dois achados ALTOS de segurança apontados em várias rodadas de auditoria consolidada.
--
-- 1) RLS de automations permitia a qualquer perfil com a permissão 'automacoes' (Gerente, por padrão) criar uma
-- segunda automação do mesmo kind de sistema, mudar o kind de uma já existente ou excluir uma automação de
-- sistema — tudo isso sem vazar entre empresas (has_perm já é escopado por client_id), mas furando a trava de
-- produto "automação de sistema é única e não deveria ser mexida por qualquer um". Corrigido com três camadas:
-- coluna managed (marca o que é de sistema), índice único parcial (torna singleton por empresa+kind quando
-- managed) e um trigger que impede mudar kind/managed de uma linha já managed, ou excluí-la — sem precisar
-- reescrever a RLS existente, que continua liberando edição de active/steps/name (é assim que a automação é
-- ativada, de propósito).
alter table public.automations add column managed boolean not null default false;
update public.automations set managed = true where kind in ('falta_deteccao', 'lembrete', 'confirmacao', 'encerramento', 'nps');
create unique index automations_managed_kind_idx on public.automations (client_id, kind) where managed;

create or replace function public.automations_protect_managed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    -- Bloqueia excluir a automação de sistema isoladamente, mas nunca trava apagar a empresa inteira: nesse
    -- caso o "on delete cascade" de clients já removeu a linha de clients antes de chegar aqui.
    if old.managed and exists (select 1 from clients where id = old.client_id) then
      raise exception 'Automação de sistema não pode ser excluída enquanto a empresa existir.';
    end if;
    return old;
  end if;
  -- "managed" é imutável por UPDATE comum nas duas direções (nem false->true nem true->false): não existe caso
  -- de uso legítimo pra uma sessão promover sozinha uma automação comum a "de sistema", e travar as duas
  -- direções evita qualquer ambiguidade sobre quando a proteção de kind abaixo se aplica.
  if new.managed is distinct from old.managed or (old.managed and new.kind is distinct from old.kind) then
    raise exception 'Automação de sistema não pode mudar de tipo nem deixar de ser de sistema.';
  end if;
  return new;
end $$;
create trigger automations_protect_managed before update or delete on public.automations
  for each row execute function public.automations_protect_managed();
revoke execute on function public.automations_protect_managed() from public, anon, authenticated;

-- Reforço na própria RLS: uma sessão autenticada nunca pode INSERIR uma automação já nascendo managed=true (só
-- os triggers de sistema fazem isso, que rodam como o dono da função — RESTRICTIVE sempre precisa ser satisfeita
-- junto com a policy "alterar" já existente, nunca a substitui).
create policy "nao cria automacao de sistema pela sessao" on public.automations as restrictive for insert with check (not managed);

-- Reescreve as 5 funções de criação automática por empresa só para marcar managed=true — mesmo corpo de cada
-- uma, sem nenhuma outra mudança de comportamento. "create or replace": nunca se edita uma migration já aplicada.
create or replace function public.clients_falta_deteccao_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, managed) values (new.id, 'falta_deteccao', 'Detecção de falta (sistema)', true, true) on conflict do nothing;
  return new;
end $$;

create or replace function public.clients_lembrete_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps, managed) values (
    new.id, 'lembrete', 'Lembrete 2h antes', false,
    jsonb_build_array(jsonb_build_object('text', 'Olá, {primeiro_nome}! Passando para lembrar que você tem um horário agendado hoje às {hora}, para {servico}, com {profissional}. Te esperamos!')),
    true
  ) on conflict do nothing;
  return new;
end $$;

create or replace function public.clients_confirmacao_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps, managed) values (
    new.id, 'confirmacao', 'Confirmação 24h antes', false,
    jsonb_build_array(jsonb_build_object('text', 'Oi, {primeiro_nome}! Passando para confirmar seu horário de {servico} hoje às {hora} com {profissional}. Você confirma sua presença?')),
    true
  ) on conflict do nothing;
  return new;
end $$;

create or replace function public.clients_encerramento_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps, managed) values (
    new.id, 'encerramento', 'Encerramento por inatividade', false,
    jsonb_build_array(jsonb_build_object('text', 'Oi! 😊 Como não tivemos mais retorno, vou encerrar nosso atendimento por enquanto. Se precisar de alguma coisa, é só me chamar novamente. Estou à disposição!')),
    true
  ) on conflict do nothing;
  return new;
end $$;

create or replace function public.clients_nps_automation()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into automations (client_id, kind, name, active, steps, managed) values (
    new.id, 'nps', 'Pesquisa de satisfação pós-atendimento', false,
    jsonb_build_array(jsonb_build_object('text', 'Olá, {primeiro_nome}! 😊
Sua conversa com a Naya foi encerrada. Gostaríamos muito de saber como foi sua experiência com nosso atendimento.

Sua avaliação leva menos de 1 minuto:
{link}

Obrigado por nos ajudar a melhorar!')),
    true
  ) on conflict do nothing;
  return new;
end $$;

-- 2) change_appointment não validava client_id internamente — seguro hoje porque os 3 chamadores de sessão
-- (painel, "Peça para a Naya") já são protegidos pela RLS de appointments, mas o único chamador service_role
-- (confirmacaoPending, em core.ts) dependia inteiramente de já ter filtrado certo antes de chamar. Parâmetro
-- novo opcional (não quebra nenhuma chamada existente, nem os ~22 testes de integração que chamam
-- posicionalmente): quando informado, a própria função garante que o agendamento pertence àquela empresa, sem
-- depender só do chamador. Quando omitido (os 3 chamadores de sessão), o comportamento é idêntico ao de antes.
-- "drop" antes do "create": a lista de parâmetros mudou, então "create or replace" criaria uma SEGUNDA função
-- sobrecarregada em vez de substituir a original — e uma chamada posicional com literais sem tipo (como as dos
-- testes) ficaria ambígua entre as duas.
drop function public.change_appointment(uuid, text, timestamptz, text);
create function public.change_appointment(target uuid, new_status text default null, new_starts_at timestamptz default null, reason text default null, p_client_id uuid default null)
returns void language plpgsql set search_path = public as $$
declare a appointments;
begin
  select * into a from appointments where id = target and (p_client_id is null or client_id = p_client_id);
  if not found then raise exception 'NAO_ENCONTRADO'; end if;
  if new_starts_at is not null then
    update appointments set starts_at = new_starts_at, ends_at = new_starts_at + (a.ends_at - a.starts_at),
      status = case when a.status in ('cancelado', 'faltou') then 'marcado' else a.status end
    where id = target;
  elsif new_status in ('marcado', 'confirmado', 'compareceu', 'faltou', 'cancelado') then
    update appointments set status = new_status, cancel_reason = case when new_status = 'cancelado' then nullif(trim(reason), '') else cancel_reason end where id = target;
  end if;
  if not found then raise exception 'SEM_PERMISSAO'; end if;
exception when exclusion_violation then
  raise exception 'HORARIO_OCUPADO';
end $$;
