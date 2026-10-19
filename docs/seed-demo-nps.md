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

## Próximos passos (análise, sem alterar o seed)

1. Medir o efeito do seed no tempo das telas (EXPLAIN das consultas do NPS e dos painéis).
2. Medir o crescimento esperado por mês com o seed parado (hoje o crescimento real vem quase só do histórico do cron).
3. Só então, com autorização, comparar opções: manter como está; mover o seed para um projeto de testes; reduzir só as execuções (`automation_runs`) preservando as respostas do NPS. Nenhuma é recomendada antes da análise.
