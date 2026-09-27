-- Ordem das respostas: Cérebro → menu com números → IA (ou IA conversa sempre). Cada resposta registra quem respondeu.

alter table public.ai_settings
  add column if not exists reply_mode text not null default 'cerebro_primeiro' check (reply_mode in ('cerebro_primeiro', 'ia_primeiro')),
  add column if not exists menu_enabled boolean not null default true,
  add column if not exists menu_options text[] not null default '{agendar,precos,endereco,pagamento,equipe}',
  add column if not exists menu_greeting text;

alter table public.messages
  add column if not exists reply_layer text check (reply_layer in ('cerebro', 'dados', 'menu', 'ia', 'equipe'));

-- Quem respondeu as mensagens da Naya no período (Cérebro, dados, menu, IA) e o custo evitado.
create or replace function public.reply_layers(target uuid, date_from timestamptz, date_to timestamptz)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'total', count(*),
    'cerebro', count(*) filter (where m.reply_layer = 'cerebro'),
    'dados', count(*) filter (where m.reply_layer = 'dados'),
    'menu', count(*) filter (where m.reply_layer = 'menu'),
    'ia', count(*) filter (where m.reply_layer = 'ia' or m.reply_layer is null),
    'without_ai_rate', case when count(*) > 0 then round(count(*) filter (where m.reply_layer in ('cerebro', 'dados', 'menu'))::numeric / count(*), 4) end
  )
  from messages m
  where m.client_id = target and m.author = 'ia' and m.direction = 'out' and m.created_at >= date_from and m.created_at < date_to;
$$;
