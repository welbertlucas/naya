-- F05b + F10: mensagem automática que não sai por motivo conhecido deixa de ser "falhou" e deixa de se perder.
--
-- automation_runs:
--   fora_da_janela  = WhatsApp oficial, o cliente não escreve há mais de 24h: a Meta só aceita modelo aprovado (F05, adiado).
--                     Não é falha e não tem nova tentativa.
--   envio_incerto   = o envio começou e não sabemos se a mensagem saiu (tempo esgotado, ou o processo caiu no meio).
--                     NUNCA é reenviado sozinho: a equipe confere na conversa.
--   attempts        = tentativas que falharam por erro temporário (5xx/429); teto de 3 no código.
--   last_error      = erro bruto do provedor (para suporte); o texto para o dono fica em "reason".
--   send_started_at = marcado logo antes de chamar o canal e limpo quando o resultado é conhecido. Se uma execução travar e
--                     for reivindicada de novo com isto preenchido, o envio pode ter saído: vira envio_incerto em vez de duplicar.
alter table public.automation_runs drop constraint automation_runs_status_check;
alter table public.automation_runs add constraint automation_runs_status_check
  check (status in ('agendado', 'processando', 'enviado', 'concluido', 'pulado', 'cancelado', 'falhou', 'fora_da_janela', 'envio_incerto'));
alter table public.automation_runs
  add column attempts int not null default 0,
  add column last_error text,
  add column send_started_at timestamptz;

-- Resumo diário: uma falha temporária do Resend (5xx/429) pode ser tentada de novo no mesmo dia, até 3 vezes no total.
-- "retryable" diz se o erro foi temporário; a trava de 3 tentativas fica no próprio claim (o dia nunca passa de 3).
alter table public.daily_summary_log
  add column attempts int not null default 1,
  add column retryable boolean not null default false;

create or replace function public.claim_daily_summary(p_client_id uuid, p_day date)
returns setof public.daily_summary_log
language sql security definer set search_path = public as $$
  insert into daily_summary_log (client_id, day, status, error, recipients, attempts, retryable, updated_at)
  values (p_client_id, p_day, 'processando', null, 0, 1, false, now())
  on conflict (client_id, day) do update
    set status = 'processando', error = null, recipients = 0, retryable = false,
        attempts = daily_summary_log.attempts + 1, updated_at = now()
    where daily_summary_log.status = 'falhou' and daily_summary_log.attempts < 3
  returning *;
$$;
revoke execute on function public.claim_daily_summary(uuid, date) from public, anon, authenticated;
grant execute on function public.claim_daily_summary(uuid, date) to service_role;
