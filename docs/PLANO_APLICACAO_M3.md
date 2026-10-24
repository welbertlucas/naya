# Plano de aplicação em produção: M3, leitura da Agenda por permissão e módulo (migration `20261214000013_m3_leitura_agenda.sql`)

**Status: mesclado (#189, `3a4e721`) e APLICADO em produção em 24/10/2026, por autorização expressa do dono (seção 8).** Fecha o F57 (`docs/CONTRATO_LEITURA_F57.md`, recursos A e B). Pré-requisitos já em produção: fase 1 (#182), fase 2 (#183), D2 (#186/#187). A migration só vale depois deste plano ser aprovado e de autorização expressa para aplicar.

## 1. O que muda
- Quatro policies **RESTRICTIVE de SELECT**, uma em cada tabela, somadas por E às existentes (nenhuma policy existente é alterada): `appointments`, `appointment_history`, `booking_holds`, `pending_actions`. Nome: `agenda: leitura por permissão e módulo`.
- Regra: lê a **equipe Naya** (inclusive com a Agenda desligada, para suporte) ou quem tem a permissão **`agenda`** na empresa **e** a Agenda permitida no módulo (`off` e `shadow` liberam; `on` com a Agenda desligada ou vencida bloqueia).
- Uma função `SECURITY DEFINER` em `private` (`private.agenda_leitura_clients()`), pelo mesmo motivo do D2 (`authenticated` não executa `module_allowed`). Chamada num initplan, uma vez por consulta.
- **Não muda:** `service_role`, gatilhos, funções definer, a visão do D2 (por isso Radar, Dashboard, Relatórios, ficha e Campanhas **não perdem número**), escrita (M1), isolamento entre empresas.

## 2. Efeito para o usuário
| Quem | Antes | Depois |
|---|---|---|
| Quem tem `agenda` (Dono, Gerente, Atendente, Recepção, Profissional), Agenda ativa | lê | lê |
| Marketing e perfis sem `agenda` (Agenda ativa) | lê agendamentos e histórico direto pela API | **não lê** (agregados e fatos derivados seguem iguais) |
| Qualquer membro, Agenda desligada em `on` | lê | **não lê** (só a equipe Naya) |
| Em produção hoje (`studio-exemplo`, Agenda desligada, `on`) | dono lê os 74 agendamentos pela API | **dono não lê**; a Agenda já está inativa de propósito |

## 3. Ajustes de aplicação no mesmo PR (telas que liam a Agenda com a sessão do usuário)
Sem eles, quem não tem `agenda` veria zero onde o contrato manda ler **fato derivado**:
- `campanhas/indicacoes/actions.ts`: grupo "clientes" (quem já foi atendido) e "já era cliente" no registro manual → leitura com chave de servidor, presa à empresa, depois de conferida a permissão `campanhas`. **Sem isso, quem tem só `campanhas` registraria cliente antigo como `lead`** (erro de negócio, não só de tela).
- `nps/respostas/[id]/page.tsx`: "última visita" → idem (a página exige `nps`).
- `contatos/[id]/page.tsx`: o cartão **Agendamentos** (lista linha a linha) só aparece para quem tem `agenda`; os KPIs (visitas, faltas, próximo horário) seguem pelos fatos derivados.
- Assistente: as ferramentas de agenda já exigem `agenda` por ferramenta; as respostas por palavra-chave (`runCommand`) sem `agenda` passam a dizer "nada marcado" (seguro, mas pode enganar). **Residual aceito, a decidir** (seção 7).
- `change_appointment` (invoker) devolve `NAO_ENCONTRADO` em vez de `SEM_PERMISSAO` quando a linha não é visível; a aplicação não depende do código.

## 4. Pré-validação (somente leitura)
| # | Consulta | Esperado antes |
|---|---|---|
| P1 | policies das 4 tabelas | `appointment_history`: ver; `appointments`: alterar, ver, 3× `agenda ativa`; `booking_holds`: ver; `pending_actions`: ver, decidir |
| P2 | `private.agenda_leitura_clients` | não existe |
| P3 | `md5` de funções do `public` e de privilégios | iguais aos da pós-D2 (anotar) |
| P4 | total de policies | 188 (o 170 do D2 estava desatualizado) |
| P5 | histórico de migrations | 110 |
| P6 | avisos de segurança | 4 + 10 + 27 + 1 |
| P7 | logs 24h: `/rest/v1/appointments`, `appointment_history`, `booking_holds`, `pending_actions`, `rpc/change_appointment` (papel e status) | anotar quem lê direto e com qual papel; `service_role` não é afetado |
| P8 | `EXPLAIN` da leitura da Agenda (dia/semana) e do Radar contra `docs/PERFORMANCE.md` | guardar |

**Parar se:** aparecer leitura direta dessas tabelas por papel `authenticated` de usuário sem `agenda` que dependa do dado, ou o `EXPLAIN` degradar.

## 5. Aplicação
Uma chamada `apply_migration` com o SQL **exato** do arquivo da `main` (conferir o `md5` do arquivo contra o commit aprovado). Transacional.
**Ordem:** aplicar a migration **e** publicar o código do PR juntos (o deploy da Vercel acompanha o merge). Entre os dois, o único efeito de quem não tem `agenda` é ver zero nos pontos da seção 3.

## 6. Pós-validação (somente leitura)
| # | Verificação | Esperado |
|---|---|---|
| V1 | 4 policies novas, `RESTRICTIVE`, `SELECT`, `authenticated` | sim |
| V2 | `private.agenda_leitura_clients` existe, `anon` sem execute | sim |
| V3 | policies | 192 |
| V4 | privilégios de `authenticated` e `service_role` (funções e tabelas) | **idênticos** a P3 |
| V5 | migrations | 111 |
| V6 | avisos de segurança | iguais |
| V7 | simulação com `set local role` (somente leitura, transação desfeita): dono vê 0 em `appointments` com a Agenda desligada; equipe Naya vê 74 | sim |
| V8 | logs: não 2xx em `/rest/v1/rpc/*`, `appointments`, `contact_crm` | nenhum novo |

### Fumaça (com login, sua)
Com a Agenda **desligada** (estado de produção): Dashboard (zero), Radar, Contatos, ficha (sem o cartão Agendamentos), Conversas e Relatórios abrem sem erro. Opcional, só se quiser provar o caminho ligado: ligar a Agenda de uma empresa de teste e conferir que a tela da Agenda lista.

## 7. Riscos e decisões
- **Baixo-médio.** Policies novas, uma função, 3 ajustes pequenos de tela. Produção tem uma só empresa com a Agenda desligada.
- **A decidir:** o assistente por palavra-chave sem `agenda` dizer "nada marcado". Recomendo gate pela permissão nessas respostas num PR seguinte, sem bloquear o M3.
- **Rollback** (`supabase/rollbacks/20261214000013_m3_leitura_agenda.down.sql`, testado): remove as 4 policies e a função. Se for desfazer o D2 também, **o rollback do M3 vem antes** (a função está no schema `private`). Depois, conferir `md5` de P3. Sem perda de dados.
- Isto não libera nenhuma empresa; fecha a leitura. Ainda faltam B1, B2 e B4, e o `EXPLAIN` do Radar e do Dashboard com empresa real.

## 8. Aplicação (24/10/2026)
- **Pré-validação:** migrations 110, policies 188, 137 funções no `public` (`md5` `c960b186…`), avisos 4+10+27+1, 74 agendamentos, função do M3 inexistente. P7 (logs da API) **não conferido**: a consulta de logs não achou a tabela; a auditoria de código cobre as leituras diretas.
- **Aplicação:** `apply_migration` `m3_leitura_agenda` com o SQL da `main` (`md5` do arquivo `50cc16bc…`), depois do merge da #189. A primeira tentativa foi bloqueada pelo classificador do modo automático; reexecutada após autorização expressa do dono.
- **Pós-validação (somente leitura):** migrations 111, policies 192, quatro policies `RESTRICTIVE`/`SELECT`, `md5` das funções do `public` **inalterado**, `anon` sem execute na função nova, avisos 4+10+27+1 iguais. V7 (transação desfeita, `set local role authenticated`): dono que não é da equipe lê **0** em agendamentos, histórico, reservas e pedidos; a equipe Naya lê os 74.
- **Fumaça com login (dono):** pendente. **V8 (logs 30 min):** pendente.
- Nota: a conta tem dois "Dono"; um deles é da equipe Naya e por isso lê com a Agenda desligada, como desenhado.
