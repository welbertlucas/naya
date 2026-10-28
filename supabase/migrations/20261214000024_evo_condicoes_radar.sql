-- Condições do EVO no Radar (docs/DESENHO_CONECTOR_EVO.md, decisões H1 e H2, aprovadas em 27/10/2026): a view contact_crm ganha quatro colunas, no fim da lista, para o Radar filtrar e contar:
--   evo_ativo          o aluno está ativo no EVO (true/false; nulo = o contato não é aluno do EVO ou o EVO não disse)
--   evo_dias_contrato  dias até o contrato acabar (negativo = já acabou; nulo = sem contrato conhecido)
--   evo_dias_sem_passagem  dias desde a última passagem na catraca (nulo = nunca passou ou não é aluno)
--   evo_devendo        o contato está na lista de Cobranças aberta por uma dívida do EVO
-- E o aniversário passa a usar também a data do EVO: days_to_birthday usa o aniversário do próprio contato e, se não houver, o mês e o dia do EVO (a conta é a mesma).
-- QUEM ENXERGA O QUÊ (H2): como em D2 (migration 20261214000012), duas "portarias" no schema private (visões do dono, fora da API) decidem, e a view, que continua security_invoker, só lê delas:
--   private.evo_members_gate  situação, contrato, passagem e aniversário: servidor (service_role e sessões de manutenção), equipe Naya e quem tem radar, clientes ou campanhas na empresa.
--   private.evo_debtors_gate  dívida: servidor, equipe Naya e quem tem a permissão campanhas (o dono tem todas). Quem só tem radar vê as outras condições, mas a de dívida nunca casa com ninguém.
-- A tabela evo_members continua só para quem tem configuracoes (E12): a portaria devolve só estas poucas colunas e só de contatos já ligados a um aluno.
-- Todo o resto do texto da view é o da migration 20261214000022 (o md5 da definição em produção, antes desta, é a47198c9f7b72ef3a7704573271d2cb2 mais a coluna created_at da 0022).
-- Rollback: supabase/rollbacks/20261214000024_evo_condicoes_radar.down.sql (view como estava; derruba e recria, porque o Postgres não tira coluna de view).

create function private.evo_member_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select perm_clients('radar') union select perm_clients('clientes') union select perm_clients('campanhas')
$$;
create function private.evo_debt_clients() returns setof uuid
language sql stable security definer set search_path = public as $$
  select perm_clients('campanhas')
$$;
revoke all on function private.evo_member_clients() from public, anon;
revoke all on function private.evo_debt_clients() from public, anon;
grant execute on function private.evo_member_clients() to authenticated, service_role;
grant execute on function private.evo_debt_clients() to authenticated, service_role;

create view private.evo_members_gate with (security_invoker = false) as
select m.contact_id, m.client_id, m.active, m.birth_md, m.last_access_date, m.membership_end, m.updated_at
from public.evo_members m
where m.contact_id is not null
  and (coalesce(current_setting('role', true), 'none') in ('none', 'service_role')
       or (select public.is_staff())
       or m.client_id = any (array(select private.evo_member_clients())));
revoke all on private.evo_members_gate from public, anon;
grant select on private.evo_members_gate to authenticated, service_role;

create view private.evo_debtors_gate with (security_invoker = false) as
select di.contact_id, di.client_id
from public.dispatch_items di
join public.dispatch_lists dl on dl.id = di.list_id and dl.kind = 'cobranca' and dl.status = 'aberta'
join public.integration_events ie on ie.id = di.event_id
join public.integration_endpoints ep on ep.id = ie.endpoint_id and ep.kind = 'evo'
where di.status = 'incluido'
  and (coalesce(current_setting('role', true), 'none') in ('none', 'service_role')
       or (select public.is_staff())
       or di.client_id = any (array(select private.evo_debt_clients())));
revoke all on private.evo_debtors_gate from public, anon;
grant select on private.evo_debtors_gate to authenticated, service_role;

create or replace view public.contact_crm with (security_invoker = true) as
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
            n.replied_at AS nps_replied_at,
            em.active AS evo_active,
            em.birth_md AS evo_birth_md,
            em.last_access_date AS evo_last_access,
            em.membership_end AS evo_membership_end,
            (EXISTS ( SELECT 1
                   FROM private.evo_debtors_gate d
                  WHERE d.contact_id = c.id)) AS evo_debt
           FROM contacts c
             LEFT JOIN LATERAL ( SELECT g.active,
                    g.birth_md,
                    g.last_access_date,
                    g.membership_end
                   FROM private.evo_members_gate g
                  WHERE g.contact_id = c.id
                  ORDER BY g.updated_at DESC
                 LIMIT 1) em ON true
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
            b.evo_active,
            b.evo_birth_md,
            b.evo_last_access,
            b.evo_membership_end,
            b.evo_debt,
            GREATEST(b.last_message_at, b.last_appt_at) AS last_activity,
                CASE
                    WHEN b.birthday IS NULL AND b.evo_birth_md IS NOT NULL THEN make_date(EXTRACT(year FROM (now() AT TIME ZONE 'America/Sao_Paulo'::text))::integer +
                    CASE
                        WHEN replace(b.evo_birth_md, '-'::text, ''::text) < to_char((now() AT TIME ZONE 'America/Sao_Paulo'::text), 'MMDD'::text) THEN 1
                        ELSE 0
                    END, substr(b.evo_birth_md, 1, 2)::integer, LEAST(substr(b.evo_birth_md, 4, 2)::integer, 28 +
                    CASE
                        WHEN substr(b.evo_birth_md, 1, 2)::integer = 2 THEN 0
                        ELSE 3
                    END)) - (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date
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
    created_at,
    evo_active AS evo_ativo,
    (evo_membership_end - (now() AT TIME ZONE 'America/Sao_Paulo'::text)::date) AS evo_dias_contrato,
    ((now() AT TIME ZONE 'America/Sao_Paulo'::text)::date - evo_last_access) AS evo_dias_sem_passagem,
    evo_debt AS evo_devendo
   FROM calc;
