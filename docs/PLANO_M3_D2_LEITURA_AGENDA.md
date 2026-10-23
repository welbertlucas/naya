# Plano do M3 + D2: leitura da Agenda por permissão e por módulo (sem migration ainda)

**Status: plano para revisão do dono, 23/10/2026. Nenhuma migration escrita, nenhuma policy ou função alterada, nada aplicado.** Fecha o que falta do F57 (`docs/CONTRATO_LEITURA_F57.md`, recursos A a E): hoje o banco já exige permissão para ler contatos (fase 2), mas **ainda não olha o módulo nem a permissão `agenda` ao ler agendamentos**.

## 1. O que existe hoje (lido em produção, somente leitura)
- `appointments` e `appointment_history`: policy `ver` **por empresa** (qualquer membro lê); escrita já exige `agenda` + módulo (M1).
- `booking_holds` e `pending_actions`: exigem `agenda`, **sem módulo**.
- **26 funções** do `public` citam `appointments` ou as tabelas irmãs; **16 são invoker de leitura** (repetem a RLS do chamador) e são o alvo:

| Função | Usada por | Recurso |
|---|---|---|
| `panel_summary`, `service_dashboard`, `alerts`, `booking_demand`, `free_professionals`, `ads_return` | Dashboard, Relatórios | D |
| `report_series`, `report_customers`, `report_offerings`, `report_professionals`, `report_top_customers`, `report_top_visitors` | Relatórios | D |
| `talk_today` | Radar | D |
| `contact_summary`, `contact_journey` e a view `contact_crm` (`security_invoker`) | ficha, Radar, Campanhas | C |
| `staff_overview` | painel da equipe Naya | D (só equipe) |
| `change_appointment` | Agenda (escrita) | coberto pelo M1 |

- As demais (`appointments_*`, `conversations_*`, `referrals_on_appointment`, `delete_contact`, `merge_contacts*`, `contact_merge_scan`) são `SECURITY DEFINER` ou gatilhos: **escrita e manutenção, fora do escopo de leitura**.

**Consequência da natureza invoker:** se eu só apertar a RLS de `appointments`, todas essas funções passam a ver menos linhas **para todo mundo que não tem `agenda`**, inclusive quem o contrato manda ler os fatos derivados (Marketing e perfis com `radar`, `clientes`, `campanhas` ou `relatorios`). Radar e segmentação perderiam "agendado", visitas e temperatura. Por isso o contrato pede duas camadas.

## 2. Opções técnicas

| | Opção | Prós | Contras |
|---|---|---|---|
| α | Reescrever as 16 funções e a view como `SECURITY DEFINER` com checagem própria | cumpre o contrato literalmente | grande: cada função muda de natureza (definer), perde a RLS das outras tabelas que lê (conversas, NPS, contatos) e precisa repetir todas as checagens; risco alto de vazamento ou de número errado |
| β | Só apertar a RLS de `appointments` (agenda + módulo) | pequeno | quebra o contrato: Marketing e Radar sem `agenda` perdem os fatos |
| **γ (recomendada)** | **Uma visão "porteiro" definer num schema não exposto + troca mecânica de `from appointments` por essa visão nas funções, que continuam invoker** | cada função mantém a RLS das outras tabelas; a regra de quem lê fatos fica num lugar só; resultado neutro (zero) automático; sem schema exposto na API | exige schema novo e testes por perfil em cada função |

### Como funcionaria a γ
1. **Schema `private`** (não está em `api.schemas = ["public","graphql_public"]`, então não aparece na API REST). `authenticated` recebe `USAGE` e `SELECT` só nas visões.
2. **Visões porteiro** (`private.agenda_appointments`, e a equivalente do histórico se alguma função precisar), com `security_invoker = false` (donas do `postgres`, ignoram a RLS) e filtro `where client_id = any (array(select … ))` calculado **uma vez por consulta**:
   - quem tem `agenda`, `radar`, `clientes`, `campanhas` ou `relatorios` (os fatos derivados aprovados no contrato) **e** módulo permitido (`module_state(client,'agenda') <> 'blocked'`), ou equipe Naya;
   - o filtro por empresa vem da própria checagem, então não há vazamento entre empresas.
3. **Funções e view `contact_crm`** passam a ler `private.agenda_appointments` onde hoje leem `appointments` (`CREATE OR REPLACE` com a mesma assinatura e o resto do corpo igual). Sem permissão ou com o módulo desligado, a visão devolve zero linhas e as funções devolvem **neutro**, sem erro.
4. **Policies restritivas de `SELECT`** em `appointments` e `appointment_history` exigindo `agenda` **e** módulo (A), e `booking_holds`/`pending_actions` ganham só a condição de módulo (B). A tela da Agenda continua lendo direto, porque exige `agenda`.
5. **Equipe Naya** lê em S2 para suporte (decisão do dono); **servidor** (`service_role`) ignora a RLS como hoje.

**Por que visão e não função:** visão simples é expandida pelo planejador e usa os índices; função `SECURITY DEFINER` não é expandida e já causou lentidão neste projeto (`docs/PERFORMANCE.md`, causa 1: RLS chamando permissão por linha). A checagem entra como subconsulta de initplan, não por linha.

## 3. Fases (cada uma: migration, testes por perfil, rollback, CI completo, autorização expressa antes de produção)
| Fase | O quê | Comportamento que muda |
|---|---|---|
| **M3-0** | Testes de caracterização por perfil e estado das 16 funções e da view (estender o #179) | nenhum (só retrato) |
| **D2** | schema `private`, visão porteiro, troca nas funções e na `contact_crm` | perfil **sem** nenhuma permissão de fatos passa a ver neutro; Agenda desligada em `on` passa a ver neutro; **Marketing, Radar e Campanhas continuam com os fatos** quando a Agenda está ativa |
| **M3** | policies restritivas em `appointments`, `appointment_history`, `booking_holds`, `pending_actions` | Marketing e perfis sem `agenda` deixam de ler a Agenda **linha a linha** (decisão 1 do contrato) |

D2 antes de M3: com M3 sozinho, as funções ainda invoker perderiam os fatos de quem não tem `agenda`.

## 4. Testes que precisam existir antes de qualquer migration
- **Matriz** identidade (dono, gerente, atendente, recepção, profissional, marketing, sem permissões, perfis só com uma permissão, equipe Naya, outra empresa, `anon`) × recurso (A, B, C, D) × estado (`off`, `shadow`, `on` com Agenda ligada, desligada e vencida): o retrato atual já está em `f57-leitura-caracterizacao.test.ts`; a meta vem do contrato.
- **Cada função** em S1 e S2, por perfil: valores corretos quando permitido, **zero ou vazio sem erro** quando não.
- **Radar** com `radar` sem `agenda`: etapa e temperatura corretas. **Campanhas** com `campanhas`: segmentação por visitas intacta.
- **Isolamento** entre empresas (`isolamento.test.ts`, métricas, `rls-visibilidade.json` com diff revisado).
- **`private` não exposto:** o teste confirma que a visão não aparece na API e que `anon` não a lê.
- **Desempenho:** `EXPLAIN` das consultas do Radar e do Dashboard contra `docs/PERFORMANCE.md`, antes e depois.
- **Rollback** de cada migration, testado localmente.

## 5. Riscos
- **Médio-alto:** mexe em 16 funções que o Dashboard, o Radar e os Relatórios usam. Mitigação: troca mecânica (só a origem de `appointments`), testes por função e perfil, CI contra o Supabase real.
- **Desempenho:** a visão precisa ser expandida pelo planejador e não pode chamar permissão por linha; medir antes de aplicar.
- **Schema `private`:** confirmar em produção que a lista de schemas expostos não o inclui (hoje `config.toml` e a API usam só `public` e `graphql_public`; verificar no painel).
- **Em produção há uma só empresa** (a do dono, Agenda desligada, com 74 agendamentos): o efeito real hoje é pequeno, mas a regra precisa estar correta antes de qualquer empresa real.
- **Piloto:** isto não libera empresa; fecha só a leitura.

## 6. Decisões que preciso do dono
1. **Opção γ** (visão porteiro + troca mecânica) ou prefere α (reescrever como definer)? Recomendo γ.
2. **Quem lê os fatos derivados (C e D):** manter `agenda`, `radar`, `clientes`, `campanhas` e `relatorios` (aprovado no contrato)? Isso inclui `relatorios` sem `agenda` lendo agregados.
3. **Ordem:** M3-0, depois D2, depois M3, cada um com autorização para aplicar. Concorda?
4. **Estimativa de tamanho:** M3-0 pequeno; D2 o maior (16 funções e a view); M3 pequeno depois do D2.

## 7. Limites
Plano baseado em leitura do catálogo de produção (funções, views, policies) e do contrato; nenhuma função lida linha a linha, nenhuma medição de desempenho, nenhuma migration escrita. A lista de funções vem de busca textual por `appointments`, `appointment_history`, `booking_holds`, `pending_actions` e `contact_crm` no corpo (uma função que acesse por outro caminho não apareceria; os testes da fase M3-0 são o que confirma a cobertura).
