# Métricas do Naya.ia

Fonte única: funções do banco em `supabase/migrations/*_metricas.sql`. Painel, e-mail das 8h e MCP só chamam e formatam (`src/lib/metrics.ts`). Todas respeitam as regras de acesso: empresa de outra pessoa volta zerada. Testes em `tests/integration/metricas.test.ts`.

Períodos sempre no fuso da empresa, com início incluído e fim excluído.

| Métrica | Definição | Função |
|---|---|---|
| Conversas | Conversas com pelo menos uma mensagem no período | `panel_summary` |
| Resolvidas só pela IA | Conversas do período que a Naya respondeu, sem transferência e sem resposta da equipe (desde 07/12/2026; antes a conversa sem resposta nenhuma também contava) | `panel_summary.ai_only` |
| Sem resposta | Conversas do período sem resposta da Naya nem da equipe e sem transferência | `panel_summary.no_reply` |
| Transferências | Pedidos de transferência para humano no período | `panel_summary.handoffs` |
| Novos contatos | Contatos criados no período | `panel_summary.new_contacts` |
| Agendamentos marcados | Criados no período, exceto cancelados | `panel_summary.booked` |
| Comparecimentos / faltas / cancelados | Atendimentos com início no período, por status | `panel_summary` |
| Taxa de comparecimento | Compareceu ÷ (compareceu + faltou) | `panel_summary.attendance_rate` |
| Vendas e faturamento | Vendas com data no período: quantidade e soma | `panel_summary.sales`, `.revenue` |
| Ticket médio | Faturamento ÷ vendas | `panel_summary.ticket` |
| NPS | % de notas 9–10 menos % de notas 0–6, no período | `panel_summary.nps` |
| Por canal | Conversas do período por canal | `panel_summary.by_channel` |
| Comparação | Mesmo período imediatamente anterior, do mesmo tamanho | `panel_compare` |
| Retorno por anúncio (fora do produto, F25) | Nenhuma tela, e-mail ou relatório usa; a função `ads_return` segue no banco, sem chamadas | `ads_return` |
| Esperando resposta | Conversa com humano cuja última mensagem é do cliente (agora) | `waiting_reply` |
| Com quem falar hoje | Nota baixa (7 dias), amanhã sem confirmar, faltou sem remarcar (7 dias), conversou e não agendou (7 dias) | `talk_today` |
| Maturidade do Cérebro | 70 pontos pelo questionário (com pesos) + até 15 por FAQ + 10 por serviços + 5 por documento | `brain_maturity` |
| Gasto de IA no dia | Soma do custo das chamadas da EMPRESA (`cost_owner = 'company'`) desde 0h, contra o teto da empresa; vetores, voz e tradução (plataforma) não entram | `ai_spend_today` |
| Custo da plataforma (painel da equipe) | Estimativa em dólar do que a Naya paga: vetores (`ai_usage` com `cost_owner = 'platform'`) + voz + tradução no período | `staff_overview.platform_cost_micros` |
| Satisfação (tela, relatórios) | NPS, promotores/passivos/detratores (quantidade e %), taxa de resposta (respostas ÷ pesquisas enviadas), por profissional, por canal, mês a mês, convites e cliques do Google | `nps_report` |
| Números do cliente (perfil) | Visitas, faltas, compras, quanto gastou, ticket, última e próxima visita, última nota | `contact_summary` |
| Radar (CRM) | Por cliente: canal, compras, faturamento, dias sem contato/compra/atendimento, dias até o aniversário, próximo horário, esperando resposta, etapa do funil, temperatura, NPS | visão `contact_crm` |
| Relatórios: série | Por dia ou mês: conversas, contatos novos, agendamentos, comparecimentos, vendas, faturamento | `report_series` |
| Relatórios: canais | Por canal: conversas, % resolvidas só pela IA, transferências, contatos novos, vendas e faturamento dos contatos do canal | `report_channels` |
| Relatórios: profissionais | Horários, comparecimentos, faltas, cancelamentos, % de faltas (faltas ÷ (compareceu + faltou)), faturamento, nota média | `report_professionals` |
| Relatórios: serviços | Horários, atendimentos, faltas, faturamento, preço médio | `report_offerings` |
| Relatórios: clientes | Base, novos, ativos (atendidos ou compraram), voltaram (já eram clientes), sumidos (compraram, nada há 90 dias); quem mais comprou | `report_customers`, `report_top_customers` |
| Indicações: por indicador | Indicações (sem as inválidas), agendaram, foram atendidos, conversão (atendidos ÷ indicações), prêmios liberados e entregues | `referral_stats` |
| Indicações: resumo | Indicadores com link, indicações, agendaram, atendidos, conversão, prêmios a entregar | `referral_summary` |
| Indicações: mês a mês | Indicações criadas e atendidos por mês (com indicador opcional) | `referral_monthly` |
| Painel de atendimento | Conversas com mensagem do cliente no período e por canal; respondidas e %; quem respondeu (IA × equipe); tempo médio da 1ª resposta (IA × equipe); transferências; espera pela equipe (da transferência à 1ª resposta da equipe); tempo de atendimento (transferência ao encerramento); agendamentos pela IA, equipe e página online; por atendente e por setor com NPS | `service_dashboard` |
| Mapa de calor | Mensagens de clientes por dia da semana × hora (fuso da empresa) e quantas a IA e a equipe responderam | `message_heatmap` |
| Fora do horário | Mensagens chegadas com a empresa fechada, % respondidas pela IA, tempo médio e as mais recentes | `after_hours` |
| Sino de alertas | Esperando resposta, notas baixas sem retorno, perguntas pendentes do Cérebro, amanhã sem confirmar, lembretes da equipe, prêmios a entregar, % do teto de IA | `alerts` |
| Perfil do contato | Última nota, média e nº de respostas; primeiro canal; quem indicou; indicações feitas e quem foi atendido | `contact_profile` |
| Quem respondeu pela Naya | Respostas da Naya no período por camada: Cérebro direto, dados da empresa (preços e agenda), menu com números e IA; % sem IA | `reply_layers` |
| Motivos de encerramento | Conversas encerradas no período por motivo escolhido pela equipe | `close_reasons_report` |
