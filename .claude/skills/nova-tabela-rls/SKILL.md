---
name: nova-tabela-rls
description: Checklist para criar ou alterar tabela, coluna, função SQL ou política RLS no Supabase da Naya com isolamento entre empresas. Use em toda migração nova.
---

# Nova tabela com RLS

Leia antes: `PLANO_NAYA.md` (seção de isolamento, só a seção), a `base.sql` (`supabase/migrations/20260927000001_base.sql`) e as 2 últimas migrações. Crie só o que a funcionalidade atual usa.

## Checklist

1. **Migração nova**: arquivo `AAAAMMDD00000N_<nome>.sql` (a próxima é `20261205000001`; o contador não é a data real). Nunca `supabase migration new` sem renomear; nunca editar migração já aplicada.
2. **Nomes**: tabelas e colunas em inglês, snake_case.
3. **Colunas obrigatórias**: `id`, `client_id` NOT NULL com FK para `clients`, `created_at`. Índice começando por `client_id`.
4. **RLS ativado** (`enable row level security`) e políticas pelas funções da base:
   - `public.can_access(target uuid) returns boolean`: equipe Naya ou membro do client `target`;
   - `public.has_perm(target uuid, perm text) returns boolean`: equipe Naya ou membro do client `target` com a permissão `perm` no papel;
   - `public.is_staff() returns boolean`: usuário está em `naya_staff`;
   - leitura e escrita normais: `can_access(client_id)`; ações restritas: `has_perm(client_id, '<perm>')`; telas só da equipe: `is_staff()`;
   - nenhuma política aberta para `anon`, salvo justificativa explícita (ex.: widget por função controlada).
5. **Funções SQL novas**:
   - evitar `SECURITY DEFINER`; as três funções acima são a exceção (com `search_path = public` fixo). Se outra for inevitável, siga o mesmo padrão;
   - `client_id` como parâmetro obrigatório, filtrado **antes** de ordenar ou limitar;
   - busca vetorial sempre filtra `client_id` primeiro.
6. **Integridade**: restrições únicas (ex.: id externo de mensagem) e de exclusão (ex.: agendamentos sem sobreposição) ficam no banco, não só no código.
7. **Dados sensíveis**: segredos só na tabela `secrets`, cifrados; nada de dados de saúde na memória do contato.
8. **Teste de isolamento (obrigatório)**: usuário da empresa A não lê, altera nem apaga dados da empresa B; o mesmo vale para código que usa `service_role`.

## Pronto quando
- A migração aplica limpa (PGlite no computador; `supabase db start` no GitHub Actions).
- Os testes de isolamento passam; lint e tipos estão limpos.
- O dono recebeu uma explicação simples do que a tabela guarda e de quem pode ver.
