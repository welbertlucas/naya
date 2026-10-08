-- F03 (etapa 1): funções SECURITY DEFINER que estavam executáveis por PUBLIC e anon sem necessidade.
-- Só muda quem pode EXECUTAR; o corpo, o search_path e as demais propriedades das funções não mudam.
-- Ficam de fora, de propósito, as 6 funções usadas pelas políticas de RLS (is_staff, access_clients, perm_clients,
-- has_perm, can_access, can_see_room): elas serão tratadas à parte, depois de mapear as consultas sem login.
-- Idempotente: revoke e grant podem ser repetidos sem efeito colateral.

-- 1) Chamadas pelo app com a sessão do usuário (e testadas assim): só authenticated e service_role.
--    As de escrita já recusam quem não tem a permissão (has_perm), então isto é defesa em profundidade.
revoke execute on function public.my_name(uuid) from public, anon;
revoke execute on function public.my_perms(uuid) from public, anon;
revoke execute on function public.nps_report(uuid, timestamptz, timestamptz) from public, anon;
revoke execute on function public.set_ai_budget(uuid, integer) from public, anon;
revoke execute on function public.update_client_details(uuid, jsonb) from public, anon;
revoke execute on function public.update_client_profile(uuid, text, text, text, text) from public, anon;
grant execute on function public.my_name(uuid) to authenticated, service_role;
grant execute on function public.my_perms(uuid) to authenticated, service_role;
grant execute on function public.nps_report(uuid, timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.set_ai_budget(uuid, integer) to authenticated, service_role;
grant execute on function public.update_client_details(uuid, jsonb) to authenticated, service_role;
grant execute on function public.update_client_profile(uuid, text, text, text, text) to authenticated, service_role;

-- 2) Gatilhos e auxiliar interna: o app nunca as chama. Gatilho não precisa de EXECUTE para disparar
--    (a permissão só é conferida na criação do gatilho), e referral_reward_text só é chamada de dentro de
--    referrals_on_appointment (SECURITY DEFINER). Ficam só com service_role.
revoke execute on function public.close_reasons_defaults() from public, anon, authenticated;
revoke execute on function public.contacts_tags_canonical() from public, anon, authenticated;
revoke execute on function public.conversation_notes_author() from public, anon, authenticated;
revoke execute on function public.conversations_protocol() from public, anon, authenticated;
revoke execute on function public.nps_touchpoints_defaults() from public, anon, authenticated;
revoke execute on function public.team_messages_author() from public, anon, authenticated;
revoke execute on function public.team_rooms_department() from public, anon, authenticated;
revoke execute on function public.team_rooms_general() from public, anon, authenticated;
revoke execute on function public.referral_reward_text(text, numeric, uuid, text) from public, anon, authenticated;
grant execute on function public.close_reasons_defaults() to service_role;
grant execute on function public.contacts_tags_canonical() to service_role;
grant execute on function public.conversation_notes_author() to service_role;
grant execute on function public.conversations_protocol() to service_role;
grant execute on function public.nps_touchpoints_defaults() to service_role;
grant execute on function public.team_messages_author() to service_role;
grant execute on function public.team_rooms_department() to service_role;
grant execute on function public.team_rooms_general() to service_role;
grant execute on function public.referral_reward_text(text, numeric, uuid, text) to service_role;
