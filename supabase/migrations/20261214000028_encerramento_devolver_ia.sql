-- Encerramento por inatividade ao devolver a conversa para a IA (humano -> ia).
-- Antes: o aviso vencia 20 min depois da ÚLTIMA mensagem do cliente. Numa conversa antiga (ex.: cliente que escreveu
-- há 41 dias) a tarefa já nascia vencida e a Naya tentava mandar "vou encerrar" na hora (visto em 06/12/2026 no
-- Instagram; no WhatsApp pelo celular, que não tem janela de 24 h, a mensagem chegaria ao cliente).
-- Agora (decisão do dono, 06/12/2026):
--   * cliente escreveu nas últimas 24 h: o aviso (Step 0) vence 20 min depois da devolução;
--   * mais de 24 h sem o cliente escrever: nenhum aviso; só o fechamento silencioso (Step 1) 20 min depois.
-- No reagendamento a tarefa recomeça do zero (created_at = now(), sem motivo antigo): o fechamento usa created_at
-- como referência de "o cliente escreveu depois", então um aviso antigo não impede o fechamento silencioso.
-- O resto do comportamento (cancelar ao ir para a equipe, contato excluído, sem automação) é igual ao da 20261205000010.
create or replace function public.conversations_encerramento() returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  last_in timestamptz;
begin
  if new.contact_id is null then
    return new; -- contato excluído: nenhuma automação de encerramento
  end if;
  if new.status = old.status then
    return new; -- "update of status" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'encerramento' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  if new.status != 'ia' then
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and conversation_id = new.id and step in (0, 1) and status = 'agendado';
  elsif old.status = 'humano' then
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and conversation_id = new.id and step in (0, 1) and status = 'agendado';
    select max(created_at) into last_in from messages where conversation_id = new.id and direction = 'in' and client_id = new.client_id;
    if last_in is null then
      return new;
    end if;
    if last_in >= now() - interval '24 hours' then
      insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
      values (new.client_id, auto_id, new.id, new.contact_id, null, 0, now() + interval '20 minutes', 'agendado', null)
      on conflict (automation_id, conversation_id, step) where conversation_id is not null and event_key is null
      do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null, reason = null, last_error = null, created_at = now();
    else
      insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
      values (new.client_id, auto_id, new.id, new.contact_id, null, 1, now() + interval '20 minutes', 'agendado', null)
      on conflict (automation_id, conversation_id, step) where conversation_id is not null and event_key is null
      do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null, reason = null, last_error = null, created_at = now();
    end if;
  end if;
  return new;
end $$;
