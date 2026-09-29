-- Etapa 5E: cadastro do cliente pela conversa. Quando a Naya pede o nome e quando exige o telefone (por empresa).
alter table public.client_settings
  add column if not exists lead_name_at text not null default 'segunda' check (lead_name_at in ('primeira', 'segunda', 'nunca')),
  add column if not exists lead_phone_at text not null default 'agendar' check (lead_phone_at in ('sempre', 'agendar', 'nunca'));
