# Seed de demonstração do NPS (studio-exemplo): decisão e análise

**Decisão do dono (19/10/2026): os dados artificiais de NPS foram preservados DE PROPÓSITO. Não apagar nem alterar.** Qualquer decisão de retenção ou de separação só vem depois de análise (esta página) e de autorização expressa do dono.

- **Não rodar `scripts/demo-nps-reset.sql`** na produção: ele apaga o seed e desfaz as telas de demonstração do NPS.
- **Não aplicar retenção por idade** em `automation_runs`, `nps_responses` ou `nps_answers`: o seed tem datas retroativas desde 01/10/2024 e seria apagado por qualquer corte por data.
- A retenção do histórico do pg_cron (job `limpeza-historico-cron`, F31) só toca `cron.job_run_details`. Não afeta o seed.

## O que é (leitura de 19/10/2026, só SELECT)

Uma única empresa (`studio-exemplo`, `clients.demo = true`) concentra o seed. Origem: `scripts/demo-nps-seed.sql`.

| Tabela | Linhas | Tamanho total | Observação |
|---|---|---|---|
| `automation_runs` | 97.648 | 35 MB (20 MB de dados, 15 MB de índices) | 97.598 da automação "Pesquisa depois do atendimento"; 99,9% com status `enviado`; 01/10/2024 a 17/10/2026 |
| `nps_answers` | 33.858 | 11 MB | 6 pontos de contato, cerca de 5.600 linhas cada |
| `nps_responses` | 9.599 | 4,4 MB | cerca de 30% com comentário |

Juntas somam cerca de 51 MB, mais de 60% do banco. O uso real (outras automações, de teste) é de 51 execuções em outubro.

Forma dos dados: execuções por mês crescem de cerca de 1.300 (10/2024) para cerca de 13.900 (08/2026), com 40 contatos; a nota média sobe de cerca de 7,7 para 8,5. Pontos de contato (média): Limpeza 8,71; Recepção 8,41; Equipamentos 7,88; Professor 7,16; Vestiários 5,19; Manutenção 4,51 (pontos fortes e fracos bem definidos, de propósito).

## Ligações a respeitar em qualquer retenção futura

- `automation_runs` apaga em cascata quando se apaga automação, contato, agendamento, conversa ou cliente.
- `nps_answers` apaga em cascata com `nps_responses`, com o ponto de contato e com o cliente.
- `nps_responses` aponta para contato, conversa, agendamento e profissional com `ON DELETE SET NULL`.
- O peso está nas execuções (`automation_runs`, 35 MB), que são o registro de envio. As respostas do NPS somam cerca de 15 MB.

## Uso do Supabase (painel, ciclo 24/09 a 24/10/2026, plano Free)

Egress 0,53 GB de 5 GB (cerca de 11%); egress em cache 0,21 GB; banco 96,5 MB no painel (82 MB pelo Postgres) de 500 MB; storage 5 MB de 1 GB; 2 usuários ativos no mês. Ingestão de logs 1,03 GB e consultas de logs 18,7 GB: a cobrança só começa depois da carência, no início de 2027. Conclusão: o Free não está apertado; o gatilho do Pro continua sendo backup gerenciado e o primeiro pagante, não o espaço.

## Análise de desempenho (19/10/2026; só SELECT e EXPLAIN, nada alterado)

Medido no banco de produção, com o seed presente. Tempos de execução no servidor, já com o cache aquecido salvo onde dito.

| Consulta | Tempo | Leitura |
|---|---|---|
| Fila do worker (`claim_automation_runs`, trecho de seleção, sem o `for update`) | 26 ms (1ª medição, a frio: 709 ms) | Varredura sequencial de `automation_runs` (97 mil linhas), porque o ramo `status = 'processando' and claimed_at < ...` não tem índice. Roda a cada 5 minutos por worker. Custo cresce com a tabela |
| Alerta de saúde do worker (`status = 'agendado'`, atrasado) | 1,3 ms | Usa o índice parcial `automation_runs_due_idx`. Sem impacto do seed |
| Resumo dos últimos 30 dias da empresa (`automation_runs` por status) | 24 ms | Usa `automation_runs_client_created_idx` |
| Lista de execuções de uma máquina (últimas 50 da pesquisa NPS) | 54 ms | Varredura sequencial (a automação tem quase todas as linhas) |
| Médias por ponto de contato, 90 dias | 448 ms (a frio); 156 ms para 2 anos (aquecido) | Varredura de `nps_answers` (34 mil linhas) |
| `nps_report` completo (tela de NPS), 30 dias e 2 anos | 415 ms e 395 ms | Quase não depende do período: o custo é fixo pelo volume do seed |

Jobs do pg_cron nas últimas 24 h: 288 execuções por dia dos workers de 5 minutos, média de 57 ms, máximo de 1,3 s, sem falhas (o job só dispara a chamada; o trabalho real fica no app).

**Conclusões:**
1. Hoje o seed **não** pesa de forma relevante: o pior caso medido é a tela de NPS, com cerca de 0,4 s no servidor.
2. O único ponto que escala com o volume é a seleção da fila do worker (varredura completa de `automation_runs` a cada 5 minutos por worker). Com 97 mil linhas custa cerca de 26 ms; com muitas vezes mais, passaria a pesar. Correção possível e sem tocar em dados: um índice parcial em `automation_runs (claimed_at) where status = 'processando'` (as linhas nesse estado são raras, então o índice fica minúsculo). É uma migration e **só vale com autorização separada**; não aplicada.
3. Em espaço: o seed ocupa cerca de 51 MB dos 500 MB do Free. Sem ele o banco teria cerca de 30 a 45 MB. Mesmo com o seed, o Free não aperta em espaço nem em tráfego (ver acima).

## Opções (nenhuma aplicada; só com autorização expressa do dono)

| Opção | Efeito | Custo / risco |
|---|---|---|
| **A. Manter como está** | Nenhuma mudança | Cerca de 51 MB (10% do Free). Latência desprezível hoje |
| **B. Índice parcial do worker** | Remove a varredura da fila; não toca em dados | Migration nova (reversível com `drop index`); ocupa quase nada |
| **C. Mover o seed para um projeto de testes** | Tira 51 MB e o peso da produção | O Free permite 2 projetos ativos e a organização já tem 2 (naya e motriz): exige plano pago ou liberar o motriz. Tira a demonstração da produção, contra a decisão de preservar |
| **D. Reduzir só as execuções (`automation_runs`)** | Economiza até cerca de 35 MB, preservando as respostas do NPS | As telas de máquina da demonstração perdem o histórico de envios. Mexe no seed: só com autorização expressa |

Leitura atual: A (com B quando houver motivo) é a opção de menor risco. C e D alteram o que o dono pediu para preservar.
