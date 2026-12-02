# F46 — Inventário de infraestrutura e fornecedores (documento interno)

> **Status:** preparatório, de 13/10/2026. Baseado no repositório. Não houve acesso a painéis, contratos nem valores de variáveis de ambiente. "Região confirmada" só é preenchida quando há evidência; caso contrário aparece **não confirmada**.

| Serviço / fornecedor | Finalidade | Evidência disponível | Região confirmada | Dados que podem ser processados | Retenção conhecida | Lacunas e próximos passos |
|---|---|---|---|---|---|---|
| **Supabase** (Postgres, Auth, Storage, pg_cron/pg_net) | Banco, autenticação, arquivos (fotos, áudios, mídias) e agendadores | `docs/PERFORMANCE.md` (`sa-east-1`); migrações | **`sa-east-1` (São Paulo)** | Todos os dados do atendimento, cadastro de usuários e mídias | Sem apagamento automático por prazo (contatos, conversas, respostas); backup dos dados é do GitHub Actions | Confirmar o plano e se há backup do próprio Supabase (`BACKUP.md` diz que o plano Free não tem) |
| **Vercel** | Hospedagem do aplicativo e funções | `vercel.json` com `"regions": ["gru1"]` | **`gru1` (São Paulo)**, para as funções | Dados em trânsito e logs de execução | Logs: não levantado | Confirmar retenção de logs da Vercel; o CDN/borda não foi analisado |
| **GitHub Actions** | CI e backup diário do banco | `.github/workflows/backup.yml`, `docs/BACKUP.md` | **Não confirmada** (infraestrutura do GitHub) | Dump completo do banco, cifrado com age (chave pública no GitHub; privada fora) | Artefato por 30 dias (`retention-days: 30`) | Local do armazenamento não especificado. Dados excluídos permanecem nos backups até expirar |
| **Google** (Gemini) | Respostas e classificações da IA, busca no material (vetores `gemini-embedding-001`, chave da plataforma), transcrição de áudio (alternativa) | `src/lib/ai.ts`, `src/lib/brain-search.ts`; uso comprovado nas evidências anteriores | **Não confirmada** | Trechos de conversa, material da empresa, áudios | Não levantada | Conferir termos do produto utilizado (local e retenção) |
| **Anthropic** | Provedor de IA opcional, com chave da empresa | `src/lib/ai.ts` (integração existe) | **Não confirmada** | Trechos de conversa, se habilitado | Não levantada | Sem chamadas registradas no período consultado. Reavaliar o uso antes da publicação |
| **OpenAI** | Provedor de IA opcional, com chave da empresa | `src/lib/ai.ts` (integração existe) | **Não confirmada** | Trechos de conversa, se habilitado | Não levantada | Idem |
| **Microsoft Azure Speech** | Transcrição de áudio, síntese de voz | `src/lib/speech.ts`; chaves da plataforma (D0) | **Não confirmada**: a região é o valor de `AZURE_SPEECH_REGION`, fora do repositório | Áudios e textos a falar | Não levantada | Conferir a região no portal do Azure (exige acesso do dono) |
| **Microsoft Azure Translator** | Tradução | `src/lib/translate.ts`; usa o endpoint global `api.cognitive.microsofttranslator.com` | **Não confirmada**; o endpoint global não garante local de processamento | Textos de mensagens a traduzir | Não levantada | Conferir a região do recurso e o local de processamento nos termos do serviço |
| **Resend** | Envio de e-mails (individuais, campanhas, relatórios) | `src/lib/email.ts` (`RESEND_API_KEY`) | **Não confirmada**: não aparece no código; é definida no painel do Resend | E-mail do destinatário, nome, conteúdo do e-mail, estado de envio | Não levantada | Conferir a região e a retenção no painel (exige acesso do dono) |
| **Meta** (WhatsApp Cloud API, Instagram) | Canais oficiais de mensagem | Adaptadores de canal; webhooks | **Não confirmada** | Mensagens, identificadores, mídias | Pela Meta; não levantada | Fora do controle da Naya.ia; descrever no acordo de tratamento |
| **Gateway não oficial (Evolution API)** | WhatsApp por QR, opção do cliente | `.env.example` (nomes `GATEWAY_*`), `docs/f44-ensaio-gateway.md`, `docs/FALTA.md` | **Não confirmada**: o local da produção não está documentado | Mensagens, mídias, identificadores | Não levantada | Registrar onde roda o gateway de produção e o que ele guarda. Sem discutir a rotação da chave (decisão tomada) |
| **Telegram** | Encerrado em 08/10/2026 | `CLAUDE.md` | Não se aplica | Histórico antigo para consulta | Mantido para consulta | Sem envio nem nova conexão |
| **Cron do Supabase para limpeza de fotos** | Apagar fotos do criador de artes sem uso há 60 dias | Migração `20261122000001_limpeza_fotos_artes.sql` | Mesma do Supabase/Vercel | Fotos de artes | 60 dias sem uso | Único cron de limpeza de dados encontrado; não cobre contatos nem conversas |

## Resumo das lacunas sem evidência

1. Região do Azure Speech e do Azure Translator (e local de processamento do Translator global).
2. Região do Resend.
3. Local de processamento de Google, Anthropic, OpenAI, Meta e GitHub.
4. Onde roda o gateway de produção (Evolution) e o que ele guarda.
5. Retenção em todos os fornecedores e nos logs da Vercel.
6. Estado real do aviso de privacidade na primeira mensagem (`src/lib/core.ts`).

## Como fechar as lacunas (sem expor segredos)

- Regiões do Azure e do Resend: o dono confere no portal/painel de cada serviço e registra aqui; não colar chaves nem valores de variáveis.
- Local do gateway: o dono informa onde ele roda.
- Retenção e local de processamento dos demais: ler os termos de cada fornecedor com o advogado.
