# Testes de integração

Rodam contra o Supabase local (precisa do Docker Desktop), nunca contra o banco de produção.

1. `npx supabase start`
2. Copie `.env.test.example` para `.env.test` com as chaves que o comando acima mostrar.
3. `npm run test:integration`

Todo teste de tabela ou rota cria duas empresas (A e B) e prova que A não lê nem altera dados de B.
