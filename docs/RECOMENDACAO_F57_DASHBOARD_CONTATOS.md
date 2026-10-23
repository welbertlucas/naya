# F57: recomendação para o Dashboard e a lista de contatos (decisão 2 do contrato)

**Estado (23/10/2026): recomendação para decisão do dono. Nada foi implementado nem aplicado.** Completa a seção 6, item 2, de `docs/CONTRATO_LEITURA_F57.md` ("quem vê o Dashboard e a lista de contatos"). As demais decisões do contrato (1, 3, 4 e 5) já foram tomadas.

## 1. O que existe hoje (lido no código e no contrato)
| | Dashboard (`/c/<slug>`) | Contatos (`/c/<slug>/contatos` e a ficha) |
|---|---|---|
| Menu | item sempre visível, **sem permissão** | seção do Radar, exige `clientes` |
| Página | **sem gate**: qualquer membro abre | **sem gate de leitura**: a permissão só controla editar (`clientes`), exportar (`exportar_dados`) e excluir; quem digita o endereço abre |
| Banco | as RPCs de métricas (`panel_*`, `service_dashboard`, `alerts`, `npsReport`…) são invoker e repetem a RLS: **por empresa** | `contacts` é lido **por empresa** (`access_clients()`), não por permissão: qualquer membro lê nome, telefone e e-mail de todos os contatos, **também direto pela API**, sem passar pela tela |
| Quem enxerga hoje | todos os membros, inclusive "sem permissões" e Marketing | idem |

O Dashboard mostra atendimento (IA × equipe), fila de espera, mapa de calor de mensagens, motivos de encerramento, NPS, alertas e, com a Agenda ligada, agendamentos. Os contatos são lidos em **34 arquivos** do app (conversas, agenda, campanhas, NPS, questionários, e-mail, exportação, Cérebro, etc.), então qualquer mudança de leitura no banco tem raio de alcance grande.

**Risco real hoje:** um membro com perfil limitado (por exemplo "sem permissões" ou Marketing) lê a base inteira de contatos e os números do painel. O menu só esconde; o banco não impede. Em produção há uma única empresa e nenhum perfil assim em uso, então é risco de antes do piloto, não incidente.

## 2. Perfis predefinidos e o que cada um precisa ver
| Perfil | Permissões | Contatos (lista e ficha) | Dashboard |
|---|---|---|---|
| Dono | todas | sim | sim |
| Gerente | todas, menos equipe, respostas de questionários, exportar e excluir | sim | sim |
| Atendente | conversas, radar, agenda, clientes, nps | sim | sim |
| Recepção | conversas, agenda, nps | **precisa ver quem é o contato** (conversa e agendamento mostram nome e telefone) | atendimento e agenda |
| Profissional | agenda, clientes | sim | agenda |
| Marketing | campanhas, nps, relatórios, cérebro | **precisa dos contatos para segmentar e enviar** | agregados (NPS, relatórios) |
| Perfil sem permissões | nenhuma | **não** | **não** |

Consequência: **não dá para exigir só `clientes`** para ler `contacts` no banco. Recepção (sem `clientes`) quebraria as Conversas e a Agenda, e Marketing (sem `clientes`) quebraria Campanhas. A regra tem que ser "ter pelo menos uma das permissões que usam o contato".

## 3. Opções

### Contatos (lista, ficha e a tabela `contacts`)
| | Opção | O que muda | Risco |
|---|---|---|---|
| **C0** | Manter como está | nada | resíduo aberto: perfil limitado lê tudo, inclusive pela API |
| **C1** | **Só a tela exige uma das permissões** (`clientes`, `conversas`, `agenda`, `radar`, `campanhas`) | quem não tem nenhuma passa a ver "sem acesso" nas páginas de Contatos e na ficha | baixo; **não fecha a API** (só a interface) |
| **C2 (recomendada)** | **C1 + policy de leitura de `contacts` e das tabelas-filhas** (`contact_identities`, `contact_memory`, etc.) exigindo uma das mesmas permissões, por uma função `SECURITY DEFINER` única que reaproveita `has_perm` | "sem permissões" deixa de ler contatos também pela API; os demais perfis seguem como hoje | **médio**: 34 pontos de leitura e a view `contact_crm` (invoker) dependem da tabela; precisa de matriz de testes por perfil e por tela, e `EXPLAIN` das policies. Rollback: soltar a policy |
| C3 | Só `clientes` (mais estrito) | Recepção e Marketing perdem a lista | **alto**: quebra Conversas, Agenda e Campanhas; não recomendo |

### Dashboard (tela e números)
| | Opção | O que muda | Risco |
|---|---|---|---|
| **D0** | Manter como está | nada | todo membro vê os números da empresa |
| **D1 (recomendada, fase 1)** | **A tela exige ao menos uma permissão operacional** (`conversas`, `radar`, `agenda`, `clientes`, `nps`, `relatorios`, `campanhas`) e **cada cartão segue a área**: atendimento exige `conversas`, agenda exige `agenda`, NPS exige `nps` | "sem permissões" vê "sem acesso"; cada perfil vê só os cartões da sua área (Marketing, por exemplo, deixa de ver atendimento e agenda) | baixo; só aplicação, sem migration |
| **D2 (fase posterior)** | **D1 + as RPCs agregadas viram `SECURITY DEFINER` com checagem de permissão e de módulo**, devolvendo neutro (zero ou vazio, nunca erro) | o banco também deixa de entregar o agregado a quem não tem a área, e a Agenda desligada devolve neutro (junto com o M3) | **médio-alto**: reescrever cerca de 17 funções; é a "opção 1, duas camadas" já aprovada; exige testes por perfil |

## 4. Recomendação
1. **Contatos: C2.** É o ponto em que há dado pessoal (nome, telefone, e-mail) exposto pela API a perfis limitados. Regra única: pode ler contato quem tem **`clientes`, `conversas`, `agenda`, `radar` ou `campanhas`** (e o dono e a equipe Naya, como hoje). Fazer em **duas fases**: primeiro C1 (tela, sem migration), depois a policy (migration própria, com testes e rollback).
2. **Dashboard: D1 agora, D2 junto do M3.** A tela e os cartões passam a seguir a área na aplicação já; o fechamento no banco entra com as funções definer que o contrato já prevê (fatos e agregados), para não reescrever duas vezes.
3. **Ordem:** (a) D1 e C1 (só aplicação, rápido e reversível); (b) testes de caracterização por perfil dos contatos (estender a #179); (c) migration C2 com período de `shadow` e autorização; (d) D2 com o M3.
4. **Não mexer** na regra de escrita nem no isolamento entre empresas (provados pelos testes).

## 5. O que muda para cada perfil se a recomendação for aceita
| Perfil | Contatos | Dashboard |
|---|---|---|
| Dono, Gerente, Atendente, Profissional | igual | igual (cartões da própria área) |
| Recepção | igual (tem `conversas` e `agenda`) | atendimento e agenda; sem cartões de áreas que não tem |
| Marketing | igual (tem `campanhas`) | NPS e relatórios; sem atendimento nem agenda, a menos que ganhe a permissão |
| Perfil sem permissões | **sem acesso** (tela e API) | **sem acesso** |
| Equipe Naya | igual (suporte) | igual |
| Outra empresa, visitante | sem acesso (como hoje) | sem acesso |

## 6. Decisões que preciso do dono
1. **Contatos:** aceita a regra "uma das permissões `clientes`, `conversas`, `agenda`, `radar`, `campanhas`" (C2, em duas fases)? Ou prefere só a tela (C1) por enquanto?
2. **Dashboard:** aceita D1 agora e D2 com o M3? Marketing deve continuar vendo atendimento (hoje vê) ou só NPS e relatórios?
3. **Lista de permissões do contato:** `nps` e `questionarios` também leem o contato (nome ao responder)? Proposta: **não** abrem a lista, mas o nome aparece nas respostas pelas funções da própria área (a confirmar nos testes).
4. Confirma que isto **não libera empresa nem autoriza aplicar nada**; cada fase tem migration, testes por perfil, rollback e autorização expressa antes de produção.

## 7. Limites
Recomendação de leitura de código e do contrato; nenhum teste novo, nenhuma medição de desempenho e nenhum dado de produção além do já registrado (uma única empresa, sem perfis limitados em uso). O raio de alcance (34 arquivos) vem de busca textual por `from("contacts")`, não de análise de fluxo; os testes de caracterização por perfil (passo b) são o que confirma o impacto real.
