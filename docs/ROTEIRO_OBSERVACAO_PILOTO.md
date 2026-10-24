# Roteiro diário de observação do primeiro piloto (B2)

**Responsável: o dono (24/10/2026).** Perfil do piloto: empresa real **sem uso da Agenda** (`on`, Agenda desligada, 0 agendamentos futuros e 0 tarefas da Agenda). Janela: **7 dias corridos** (`docs/LIBERACAO_GRADUAL_MODULOS.md`, seção 2), com **uma checagem por dia** (cerca de 10 minutos), de preferência no mesmo horário, e uma checagem extra logo depois de qualquer troca de estado. Tudo aqui é **somente leitura**; nada altera a empresa. Troca de modo, ligar módulo e rollback só com autorização expressa.

Pedido ao Claude: "faça a checagem do dia do piloto <empresa>" executa os itens 1 a 5 abaixo (consultas ao banco e logs) e devolve o quadro da seção 7. Os itens 6 e 7 são seus (precisam de login).

## 1. Saúde geral (1 minuto)
- `GET <domínio do app>/api/health/worker` deve responder `200 {"ok":true,"worker":"ok"}`. `503` = batimento parado ou fila atrasada: **investigar na hora**.
- `GET <domínio do app>/api/health/db` deve responder `200`.
- Última `main` com CI verde e a Vercel com o deploy atual em `success`.

## 2. Estado e eventos da empresa
```sql
-- Estado esperado: enforcement on, Agenda disabled, sem vencimento
select c.slug, c.module_enforcement, m.status, m.valid_until
from clients c left join client_modules m on m.client_id = c.id and m.module_key = 'agenda'
where c.id = '<id da empresa>';

-- Quem trocou o quê (esperado: nada novo fora do que você autorizou)
select action, summary, by_user, created_at from client_module_events
where client_id = '<id>' and action <> 'shadow_block' and created_at > now() - interval '2 days' order by created_at desc;
```

## 3. A Agenda continua vazia e a fila continua limpa
```sql
-- Esperado: 0 e 0. Qualquer valor acima de 0 = alguém criou ou importou agendamento (o cenário do piloto mudou)
select (select count(*) from appointments where client_id = '<id>') as agendamentos,
       (select count(*) from automation_runs where client_id = '<id>' and appointment_id is not null) as tarefas_da_agenda;

-- Tarefas que NÃO são da Agenda canceladas por engano (esperado: nenhuma linha)
select a.kind, count(*) from automation_runs r join automations a on a.id = r.automation_id
where r.client_id = '<id>' and r.reason = 'modulo_desligado' and r.appointment_id is null
  and a.kind in ('encerramento', 'nps', 'aniversario') group by a.kind;

-- Fila principal parada? (esperado: 0 atrasadas há mais de 15 min)
select count(*) from automation_runs
where client_id = '<id>' and status = 'agendado' and due_at < now() - interval '15 minutes' and (channel is null or channel <> 'email');
```

## 4. Segurança e isolamento (uma vez por dia)
- Avisos de segurança do Supabase iguais ao último registro (hoje: 4+10+27+1).
- Policies e migrations nos números esperados (hoje: 192 policies, 112 migrations). Mudança sem autorização = parar.
- Nenhuma linha de `client_modules` ou `client_module_events` desta empresa visível para outra (o teste "Isolamento no Supabase completo" na `main` verde cobre; olhar o CI do dia).

## 5. Logs (últimas 24 h)
- Supabase, API: respostas `4xx` e `5xx` novas em `/rest/v1/rpc/*`, `contact_crm`, `contacts`, `conversations`, `nps_responses`. Esperado: nenhuma nova além do ruído de sempre.
- Supabase, Postgres: `permission denied` e `row-level security`. Esperado: nenhum de usuário real.
- Vercel, runtime: erros novos nas rotas `/c/<slug>/*` (Dashboard, Radar, Contatos, Conversas, Relatórios).

## 6. Fumaça rápida com login (2 minutos, a sua)
Com o perfil do dono da empresa piloto: Dashboard, Radar, Contatos (e uma ficha), Conversas e Relatórios abrem sem erro. Esperado: **números de agendamento em zero** e **sem o cartão Agendamentos** na ficha. O menu não mostra a Agenda.

## 7. Contato com o cliente
Alguma reclamação, dúvida ou "não consigo abrir X"? Qualquer relato de algo que **não** é da Agenda é sinal de problema.

## Sinais de problema (qualquer um aciona a seção 7 do plano de liberação)
Empresa sem conseguir usar algo que não é da Agenda; `503` em `/api/health/worker`; tarefa de encerramento, NPS ou aniversário cancelada por `modulo_desligado`; erro novo nos logs; agendamento ou tarefa da Agenda aparecendo; policies, migrations ou avisos de segurança fora do esperado; reclamação do dono da empresa.

## Registro do dia
| Dia | Saúde (1) | Estado e eventos (2) | Agenda e fila (3) | Segurança (4) | Logs (5) | Fumaça (6) | Cliente (7) | Decisão |
|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | |
| 2 | | | | | | | | |
| 3 | | | | | | | | |
| 4 | | | | | | | | |
| 5 | | | | | | | | |
| 6 | | | | | | | | |
| 7 | | | | | | | | |

**Saída da janela:** sete dias sem sinal de problema, com ao menos um dia útil de movimento normal. Quem decide é o dono; o resultado vira registro em `docs/LIBERACAO_GRADUAL_MODULOS.md`.

## Limites
- O `shadow_block` só existe em empresas em `shadow`; no piloto em `on` ele não aparece (esperado). Se o piloto entrar antes por `shadow`, usar as consultas da seção 3 do plano de liberação.
- Não há alerta automático para eventos de módulo: a rotina depende de alguém olhar (por isso a checagem diária).
- As consultas foram **validadas contra a `studio-exemplo`** em 24/10/2026 (rodam sem erro); não há empresa piloto escolhida ainda. Na `studio-exemplo` os valores **não** são os do piloto (74 agendamentos e 50 tarefas da Agenda, porque é a empresa de exemplo); no piloto o esperado é 0 e 0. Os 4 eventos de módulo dela nos últimos dias são os ensaios de 22/10.
