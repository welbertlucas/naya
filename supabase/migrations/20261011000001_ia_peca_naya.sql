-- IA na barra "Peça para a Naya": liga/desliga por empresa (começa desligada, sem custo)
-- e o uso dela fica registrado em ai_usage com a tarefa "assistant".
alter table public.ai_settings
  add column if not exists assistant_ai boolean not null default false;

alter table public.ai_usage
  drop constraint if exists ai_usage_task_check,
  add constraint ai_usage_task_check check (task in ('chat', 'assistant', 'classify', 'transcribe', 'embed', 'summary', 'interview'));
