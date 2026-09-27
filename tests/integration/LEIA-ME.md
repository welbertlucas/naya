# Testes de integração e de isolamento

Sem Docker no computador. Dois jeitos, nunca contra o banco de produção:

1. **No computador (rápido):** PGlite, um Postgres completo que roda dentro do Vitest. Aplica as migrações de `supabase/migrations`, simula os papéis do Supabase (`anon`, `authenticated`, `auth.uid()`) e testa as regras de acesso. `npm run test:integration`.
2. **No GitHub Actions (completo):** a cada envio, o GitHub liga o Supabase inteiro (`supabase start`), aplica as migrações e roda os mesmos testes contra ele, incluindo login e agendador.

Todo teste de tabela ou rota cria duas empresas (A e B) e prova que A não lê nem altera dados de B.

Criado na Etapa 2B, junto com as primeiras tabelas.
