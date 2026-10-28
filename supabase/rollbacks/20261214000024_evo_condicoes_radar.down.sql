-- Rollback da 20261214000024: a view contact_crm volta à definição da 0022 (com created_at, sem as colunas do EVO e com o aniversário só do contato) e as duas portarias saem.
-- Reverter o código primeiro: ele filtra pelas colunas evo_* quando uma condição do EVO é usada. Filtros salvos com condições do EVO deixam de funcionar até a volta.
-- O Postgres não tira coluna de view com create or replace: derruba e recria, com as mesmas permissões (postgres, authenticated e service_role). Nenhuma outra view depende dela.

drop view public.contact_crm;
create view public.contact_crm with (security_invoker = true) as
WITH base AS (
         SELECT c.id,
            c.client_id,
            c.name,
            c.phone,
            c.email,
            c.source,
            c.ad_id,
            c.tags,
            c.consent_at,
            c.consent_channel,
            c.opted_out_at,
            c.last_message_at,
            c.created_at,
            c.birthday,
            c.assigned_to,
            c.temperature,
            c.notes,
            c.cep,
            c.street,
            c.street_number,
            c.complement,
            c.neighborhood,
            c.city,
            c.pipeline_stage,
            c.cpf,
            ( SELECT ci.channel_kind
                   FROM contact_identities ci
                  WHERE ci.contact_id = c.id
                  ORDER BY ci.created_at
                 LIMIT 1) AS channel,
            ( SELECT count(*) AS count
                   FROM sales s
                  WHERE s.contact_id = c.id) AS purchases,
            ( SELECT COALESCE(sum(s.amount), 0::numeric) AS "coalesce"
                   FROM sales s
                  WHERE s.contact_id = c.id) AS revenue,
            ( SELECT max(s.sold_at) AS max
                   FROM sales s
                  WHERE s.contact_id = c.id) AS last_purchase_at,
            ( SELECT max(a.starts_at) AS max
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.status = 'compareceu'::text) AS last_attended_at,
            ( SELECT min(a.starts_at) AS min
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND (a.status = ANY (ARRAY['marcado'::text, 'confirmado'::text])) AND a.starts_at > now()) AS next_appointment_at,
            ( SELECT a.status
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.starts_at <= now() AND (a.status = ANY (ARRAY['compareceu'::text, 'faltou'::text, 'cancelado'::text]))
                  ORDER BY a.starts_at DESC
                 LIMIT 1) AS last_appt_status,
            ( SELECT max(a.starts_at) AS max
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.starts_at <= now()) AS last_appt_at,
            ( SELECT count(*) AS count
                   FROM private.agenda_appointments a
                  WHERE a.contact_id = c.id AND a.status = 'compareceu'::text) AS visit_count,
            (EXISTS ( SELECT 1
                   FROM conversations v
                  WHERE v.contact_id = c.id AND v.status <> 'encerrada'::text AND (( SELECT m.direction
                           FROM messages m
                          WHERE m.conversation_id = v.id
                          ORDER BY m.created_at DESC, m.id DESC
                         LIMIT 1)) = 'in'::text)) AS awaiting_reply,
            n.id AS nps_response_id,
            n.score AS nps_score,
            n.comment AS nps_comment,
            n.created_at AS nps_answered_at,
            n.replied_at AS nps_replied_at
           FROM contacts c
             LEFT JOIN LATERAL ( SELECT x.id,
                    x.client_id,
                    x.contact_id,
                    x.conversation_id,
                    x.score,
                    x.comment,
                    x.created_at,
                    x.channel,
                    x.professional_id,
                    x.appointment_id,
                    x.review_requested_at,
                    x.review_clicked_at,
                    x.reply_text,
                    x.reply_channel,
                    x.replied_at,
                    x.replied_by_name
                   FROM nps_responses x
                  WHERE x.contact_id = c.id
                  ORDER BY x.created_at DESC
                 LIMIT 1) n ON true
          WHERE c.merged_into IS NULL
        ), calc AS (
         SELECT b.id,
            b.client_id,
            b.name,
            b.phone,
            b.email,
            b.source,
            b.ad_id,
            b.tags,
            b.consent_at,
            b.consent_channel,
            b.opted_out_at,
            b.last_message_at,
            b.created_at,
            b.birthday,
            b.assigned_to,
            b.temperature,
            b.notes,
            b.cep,
            b.street,
            b.street_number,
            b.complement,
            b.neighborhood,
            b.city,
            b.pipeline_stage,
            b.cpf,
            b.channel,
            b.purchases,
            b.revenue,
            b.last_purchase_at,
            b.last_attended_at,
            b.next_appointment_at,
            b.last_appt_status,
            b.last_appt_at,
            b.visit_count,
            b.awaiting_reply,
            b.nps_response_id,
            b.nps_score,
            b.nps_comment,
            b.nps_answered_at,
            b.nps_replied_at,
            GREATEST(b.last_message_at, b.last_appt_at) AS last_activity,
                CASE
                    WHEN b.birthday IS NULL THEN NULL::integer
                    ELSE make_date(EXTRACT(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'::text))::integer +
                    CASE
                        WHEN to_char(b.birthday::timestamp with time zone, 'MMDD'::text) < to_char((now() AT TIME ZONE 'America/Sao_Paulo'::text), 'MMDD'::text) THEN 1
                        ELSE 0
                    END, EXTRACT(month FROM b.birthday)::integer, LEAST(EXTRACT(day FROM b.birthday)::integer, 28 +
                    CASE
                        WHEN EXTRACT(month FROM b.birthday) = 2::numeric THEN 0
                        ELSE 3
                    END)) - (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date
                END AS days_to_birthday
           FROM base b
        )
 SELECT id,
    client_id,
    name,
    phone,
    email,
    channel,
    tags,
    assigned_to,
    birthday,
    notes,
    opted_out_at IS NOT NULL AS opt_out,
    purchases,
    revenue,
    last_activity,
        CASE
            WHEN last_activity IS NULL THEN NULL::integer
            ELSE floor(EXTRACT(epoch FROM now() - last_activity) / 86400::numeric)::integer
        END AS days_since_activity,
        CASE
            WHEN last_purchase_at IS NULL THEN NULL::integer
            ELSE floor(EXTRACT(epoch FROM now() - last_purchase_at) / 86400::numeric)::integer
        END AS days_since_purchase,
        CASE
            WHEN last_attended_at IS NULL THEN NULL::integer
            ELSE floor(EXTRACT(epoch FROM now() - last_attended_at) / 86400::numeric)::integer
        END AS days_since_attendance,
    days_to_birthday,
    next_appointment_at,
    COALESCE(last_appt_status,
        CASE
            WHEN last_message_at IS NOT NULL THEN 'mensagem'::text
            ELSE NULL::text
        END) AS last_event,
    awaiting_reply,
    COALESCE(pipeline_stage,
        CASE
            WHEN 'perdido'::text = ANY (tags) THEN 'perdido'::text
            WHEN next_appointment_at IS NOT NULL THEN 'agendado'::text
            WHEN visit_count > 0 THEN 'cliente'::text
            WHEN 'interessado'::text = ANY (tags) THEN 'qualificado'::text
            WHEN last_activity < (now() - '60 days'::interval) THEN 'perdido'::text
            WHEN created_at > (now() - '3 days'::interval) THEN 'novo'::text
            ELSE 'follow_up'::text
        END) AS pipeline_stage,
    COALESCE(temperature,
        CASE
            WHEN next_appointment_at IS NOT NULL OR ('interessado'::text = ANY (tags)) AND last_activity > (now() - '3 days'::interval) THEN 'quente'::text
            WHEN last_activity > (now() - '14 days'::interval) THEN 'morno'::text
            ELSE 'frio'::text
        END) AS temperature,
    nps_response_id,
    nps_score,
        CASE
            WHEN nps_score IS NULL THEN NULL::text
            WHEN nps_score >= 9 THEN 'promotor'::text
            WHEN nps_score >= 7 THEN 'passivo'::text
            ELSE 'detrator'::text
        END AS nps_category,
    nps_comment,
    nps_answered_at,
    nps_replied_at,
    visit_count AS visits,
    created_at
   FROM calc;

grant all on public.contact_crm to authenticated, service_role;

drop view private.evo_debtors_gate;
drop view private.evo_members_gate;
drop function private.evo_debt_clients();
drop function private.evo_member_clients();
