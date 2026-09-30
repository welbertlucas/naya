-- Escrever textos e copys com a IA conectada da empresa (Textos e copys, antiga "Legendas e copys").
alter table public.ai_usage
  drop constraint if exists ai_usage_task_check,
  add constraint ai_usage_task_check check (task in ('chat', 'assistant', 'report', 'copy', 'classify', 'transcribe', 'embed', 'summary', 'interview'));
