# Métricas do Naya.ia

Fonte única: funções do banco em `supabase/migrations/*_metricas.sql`. Painel, e-mail das 8h e MCP só chamam e formatam (`src/lib/metrics.ts`). Todas respeitam as regras de acesso: empresa de outra pessoa volta zerada. Testes em `tests/integration/metricas.test.ts`.

Períodos sempre no fuso da empresa, com início incluído e fim excluído.

| Métrica | Definição | Função |
|---|---|---|
| Conversas | Conversas com pelo menos uma mensagem no período | `panel_summary` |
| Resolvidas só pela IA | Conversas do período sem transferência e sem resposta da equipe | `panel_summary.ai_only` |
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
| Retorno por anúncio | Contatos que chegaram pelo anúncio, agendamentos e vendas deles no período | `ads_return` |
| Esperando resposta | Conversa com humano cuja última mensagem é do cliente (agora) | `waiting_reply` |
| Com quem falar hoje | Nota baixa (7 dias), amanhã sem confirmar, faltou sem remarcar (7 dias), conversou e não agendou (7 dias) | `talk_today` |
| Maturidade do Cérebro | 70 pontos pelo questionário (com pesos) + até 15 por FAQ + 10 por serviços + 5 por documento | `brain_maturity` |
| Gasto de IA no dia | Soma do custo das chamadas desde 0h, contra o teto da empresa | `ai_spend_today` |
