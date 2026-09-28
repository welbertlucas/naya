-- A Naya responde em áudio quando o cliente manda áudio (Azure Speech, chave da Naya para todas as empresas).
alter table public.ai_settings
  add column if not exists voice_reply boolean not null default false,
  add column if not exists voice_gender text not null default 'feminina' check (voice_gender in ('feminina', 'masculina'));

-- Cada fala gerada fica registrada (caracteres) para respeitar o teto mensal da cota grátis.
create table public.speech_usage (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients (id) on delete cascade,
  conversation_id uuid,
  chars int not null check (chars >= 0),
  lang text not null,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index speech_usage_time_idx on public.speech_usage (created_at desc);
alter table public.speech_usage enable row level security;
create policy "ver" on public.speech_usage for select using (public.has_perm(client_id, 'configuracoes'));
