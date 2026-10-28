# Plano de aplicação em produção: coluna `created_at` na view `contact_crm` (migration `20261214000022_contact_crm_created_at.sql`)

Fatia M2 do `docs/DESENHO_RADAR_CAMPANHAS.md`. Nada disto foi aplicado: tudo aqui precisa da autorização do dono.

## 1. O que muda
**Banco (migration):** a view `public.contact_crm` ganha uma coluna, `created_at` (a data de cadastro do contato), no fim da lista. Nenhuma outra coluna muda, nem a forma de calcular nada: o texto do resto da view é igual ao da migration `20261214000012` e ao que está em produção (conferido por `md5` da definição: `a47198c9f7b72ef3a7704573271d2cb2`). `create or replace view` mantém dono e permissões, e `security_invoker = true` continua valendo. Sem dados novos, sem tabela nova, sem policy nova.

**Código:**
- **Radar:** duas condições novas nos filtros, "Cadastrados nos últimos (dias)" e "Cadastrados há mais de (dias)". Antes eram só do E-mail Marketing.
- **Máquina de e-mail "para um público":** o público passa a ser escolhido entre os do Radar (lista pronta, filtro salvo, etiquetas ou todos os contatos). O formulário próprio de filtros saiu. Máquinas antigas guardam as condições que já têm (opção "Manter os filtros desta máquina"). Um filtro salvo que for apagado deixa a máquina sem ninguém para enviar (nunca manda para todos por engano).
- O público de campanha e o da máquina usam o mesmo resolvedor (`src/lib/audience-resolve.ts`).

## 2. Estado de produção (leitura de 28/10/2026, somente leitura)
| Item | Valor |
|---|---|
| Colunas de `contact_crm` | 30, a última é `visits` |
| Views que dependem de `contact_crm` | 0 |
| Máquinas de e-mail / com filtro de cadastro | 3 / 0 |
| Filtros salvos no Radar | 0 |

## 3. Ordem
1. **Aplicar a migration antes de mesclar o PR.** O código novo filtra por `created_at` quando a condição é usada; antes da migration, só um filtro que use a condição nova daria erro. Hoje nenhuma máquina nem filtro usa, então a ordem inversa também não quebra nada, mas a ordem acima é a segura.
2. Mesclar o PR (o deploy publica o código).

## 4. Antes de aplicar (somente leitura)
Repetir a consulta da seção 2 e conferir o `md5` da definição da view (`a47198c9f7b72ef3a7704573271d2cb2`). Se mudou, parar e refazer a migration a partir da definição nova.

## 5. Depois de aplicar (somente leitura)
- `contact_crm` com 31 colunas, a última `created_at`; `visits` é a penúltima.
- `reloptions` com `security_invoker=true`; permissões de `postgres`, `authenticated` e `service_role` como antes.
- Uma consulta de contagem de `contact_crm` por empresa devolve o mesmo número de antes.
- No Radar, criar um filtro com "Cadastrados nos últimos 30 dias" e ver a contagem.

## 6. Rollback
- **Primeiro**, reverter o código (reverter o PR): ele filtra por `created_at` quando a condição é usada.
- **Depois**, aplicar `supabase/rollbacks/20261214000022_contact_crm_created_at.down.sql`: derruba a view e a recria sem a coluna, com `grant all` para `authenticated` e `service_role`. O Postgres não tira coluna de view com `create or replace`. Nenhum dado é apagado.
- **Ordem entre rollbacks:** o rollback do D2 (`20261214000012`) recria a view sem `created_at`; se a migration 22 estiver aplicada, a descida dela (`20261214000022`) vem **antes** da do D2. O teste do D2 já faz nessa ordem.
- Se algum filtro salvo já usar as condições de cadastro, ele deixa de funcionar até a coluna voltar.

## 7. Riscos e limites
- Quem não tiver a migration aplicada e criar um filtro com a condição nova verá a lista vazia ou um erro de consulta; por isso a ordem da seção 3.
- Máquinas de e-mail antigas continuam com as condições que têm, inclusive as de cadastro; elas passam a filtrar no banco (antes filtravam em código, depois da busca).
- O modelo "Aniversariantes da semana" já saiu (M4).
- Telas não conferidas logado no navegador.

## 8. O que precisa da sua autorização
1. Aplicar a migration em produção, com a pré e a pós-validação.
2. Mesclar o PR.
