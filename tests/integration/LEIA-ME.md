# Testes de integração e de isolamento

Sem Docker no computador. Dois jeitos, nunca contra o banco de produção:

1. **No computador (rápido):** PGlite, um Postgres completo que roda dentro do Vitest. Aplica as migrações de `supabase/migrations`, simula os papéis do Supabase (`anon`, `authenticated`, `auth.uid()`) e testa as regras de acesso. `npm run test:integration`.
2. **No GitHub Actions (completo):** a cada envio, o GitHub liga o Supabase inteiro (`supabase start`), aplica as migrações e roda os mesmos testes contra ele, incluindo login e agendador.

Todo teste de tabela ou rota cria duas empresas (A e B) e prova que A não lê nem altera dados de B.

Criado na Etapa 2B, junto com as primeiras tabelas.

## Varredura de datas fixas (F28)

Para conferir se algum teste depende do dia em que roda, adiante o relógio só no seu computador:

```
NAYA_CLOCK_OFFSET_DAYS=90 npm run test:unit
NAYA_CLOCK_OFFSET_DAYS=90 npm run test:integration
```

`tests/support/clock-offset.ts` adianta só o `Date` (os timers seguem reais) e o PGlite herda o relógio, então o `now()` do banco acompanha. Sem a variável nada muda; no GitHub Actions ela não é usada. Em teste novo, não escreva data fixa no futuro: use `addDaysISO(n)` (`@/lib/csv`) ou `new Date(Date.now() + ...)`.
