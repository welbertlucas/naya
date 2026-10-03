-- Responder uma resposta de pesquisa personalizada pelo WhatsApp do aparelho da equipe (wa.me): a avaliação do NPS
-- tradicional já aceitava 'whatsapp_manual'; a pesquisa personalizada só aceitava 'email' e 'fila'.
alter table public.survey_responses drop constraint survey_responses_reply_channel_check;
alter table public.survey_responses add constraint survey_responses_reply_channel_check check (reply_channel in ('email', 'fila', 'whatsapp_manual'));
