-- Etapa 5D: aprender com a equipe. Sugestão em "Ensine a Naya" diz de onde veio (resposta da IA ou da equipe).
alter table public.brain_pending add column if not exists origin text not null default 'ia' check (origin in ('ia', 'equipe'));
