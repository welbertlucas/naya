-- F08: exclusão de contato (LGPD). Regra de produto: excluir o contato e os dados diretamente ligados a ele, PRESERVANDO o histórico
-- das conversas (conversas, mensagens, notas e mídia). A conversa continua aberta para consulta, identificada na tela como "Contato excluído".
-- Nada aqui é anonimização: o que sai, sai de vez. Esta migração NÃO apaga dados; só prepara o esquema e cria a operação oficial.
--
-- 1) conversations.contact_id passa a aceitar nulo e a FK vira SET NULL (antes: NOT NULL + CASCADE, que apagaria o histórico junto com o contato).
--    A FK composta (client_id, contact_id) continua como está: com contact_id nulo ela não é conferida.
alter table public.conversations alter column contact_id drop not null;
alter table public.conversations drop constraint conversations_contact_id_fkey;
alter table public.conversations
  add constraint conversations_contact_id_fkey foreign key (contact_id) references public.contacts(id) on delete set null;

-- 2) Gatilhos de conversa seguros para conversa sem contato: sem contato não há NPS, Máquina nem lembrete a criar.
--    Só entra o "return new" do início; o resto de cada função é igual ao anterior.
create or replace function public.conversations_nps() returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  blocked boolean;
begin
  if new.contact_id is null then
    return new; -- contato excluído: não há a quem perguntar
  end if;
  if new.status = old.status then
    return new; -- "update of status" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  if new.status != 'encerrada' then
    return new;
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'nps' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  select exists(
    select 1 from appointments where client_id = new.client_id and contact_id = new.contact_id and status in ('marcado', 'confirmado')
  ) into blocked;
  if blocked then
    return new;
  end if;
  insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
  values (new.client_id, auto_id, new.id, new.contact_id, null, 0, now() + interval '15 minutes', 'agendado', null)
  on conflict (automation_id, conversation_id, step) where conversation_id is not null and event_key is null do nothing;
  return new;
end $$;

create or replace function public.conversations_encerramento() returns trigger language plpgsql security definer set search_path = public as $$
declare
  auto_id uuid;
  last_in timestamptz;
begin
  if new.contact_id is null then
    return new; -- contato excluído: nenhuma automação de encerramento
  end if;
  if new.status = old.status then
    return new; -- "update of status" dispara pela coluna estar no SET, não só quando o valor muda de verdade
  end if;
  select id into auto_id from automations where client_id = new.client_id and kind = 'encerramento' and managed order by created_at limit 1;
  if auto_id is null then
    return new;
  end if;
  if new.status != 'ia' then
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and conversation_id = new.id and step in (0, 1) and status = 'agendado';
  elsif old.status = 'humano' then
    update automation_runs set status = 'cancelado'
    where automation_id = auto_id and conversation_id = new.id and step in (0, 1) and status = 'agendado';
    select max(created_at) into last_in from messages where conversation_id = new.id and direction = 'in';
    if last_in is not null then
      insert into automation_runs (client_id, automation_id, conversation_id, contact_id, appointment_id, step, due_at, status, claimed_at)
      values (new.client_id, auto_id, new.id, new.contact_id, null, 0, last_in + interval '20 minutes', 'agendado', null)
      on conflict (automation_id, conversation_id, step) where conversation_id is not null and event_key is null
      do update set due_at = excluded.due_at, status = 'agendado', claimed_at = null;
    end if;
  end if;
  return new;
end $$;

create or replace function public.conversations_custom_machines() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.contact_id is null then
    return new; -- contato excluído: nenhuma Máquina personalizada
  end if;
  if new.status = 'encerrada' and old.status is distinct from new.status then
    begin
      perform custom_machines_spawn(new.client_id, 'conversa_encerrada', new.contact_id, null, new.id, new.id::text);
    exception when others then
      raise warning 'máquinas personalizadas (conversa %): %', new.id, sqlerrm;
    end;
  end if;
  return new;
end $$;
-- create or replace mantém as permissões já dadas; os gatilhos não precisam de EXECUTE para disparar.

-- 3) Auditoria da exclusão. SEM dados pessoais do contato: só o identificador técnico (sem FK, o contato deixa de existir), quem executou,
--    quando e contagens. Só a função delete_contact (e o servidor) escreve; ler exige a permissão excluir_contatos.
create table public.contact_deletion_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  contact_id uuid not null,
  deleted_by_user_id uuid,
  deleted_by_name text,
  deleted_at timestamptz not null default now(),
  operation text not null default 'delete_contact',
  result jsonb not null default '{}'
);
create index contact_deletion_log_client_idx on public.contact_deletion_log (client_id, deleted_at desc);
alter table public.contact_deletion_log enable row level security;
create policy ver on public.contact_deletion_log for select
  using ((select is_staff()) or client_id = any (array(select perm_clients('excluir_contatos'))));
revoke all on public.contact_deletion_log from public, anon, authenticated;
grant select on public.contact_deletion_log to authenticated;
grant select, insert, update, delete on public.contact_deletion_log to service_role;

-- 4) A operação oficial. Ordem: desliga as conversas do contato (ficam, sem contato), encerra as abertas sem disparar nada, apaga o que é do
--    contato (questionários, pesquisas, NPS, agenda, tarefas, indicações, memória, identidades, registros de mesclagem) e por fim o cadastro.
--    As proteções *_immutable só bloqueiam UPDATE; aqui só há DELETE, na ordem certa. `sales` fica (contact_id vira nulo pela FK).
create or replace function public.delete_contact(target uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c contacts;
  fam uuid[];
  conv_ids uuid[];
  n bigint;
  counts jsonb := '{}';
  paths text[];
  uname text;
  log_id uuid;
begin
  select * into c from contacts where id = target for update;
  if c.id is null or not public.has_perm(c.client_id, 'excluir_contatos') then
    raise exception 'sem acesso a este contato' using errcode = '42501';
  end if;
  if c.merged_into is not null then
    raise exception 'Este cadastro foi mesclado em outro. Exclua a partir do cadastro ativo.' using errcode = 'P0001';
  end if;
  uname := coalesce(public.my_name(c.client_id), 'Equipe');

  -- O cadastro e os duplicados arquivados da mesma pessoa (mesclagem).
  fam := array(select id from contacts where merged_into = target and client_id = c.client_id) || target;
  paths := array(select distinct photo_path from contacts where id = any (fam) and photo_path like c.client_id::text || '/%');

  -- Conversas: ficam, sem contato. As abertas são encerradas DEPOIS de perder o contato (os gatilhos de NPS e Máquinas não fazem nada sem contato).
  conv_ids := array(select id from conversations where contact_id = any (fam));
  update conversations set contact_id = null where id = any (conv_ids);
  update conversations set status = 'encerrada', close_reason = 'contato_excluido', closed_by_name = uname
    where id = any (conv_ids) and status <> 'encerrada';
  get diagnostics n = row_count; counts := counts || jsonb_build_object('conversas_encerradas', n, 'conversas_preservadas', coalesce(array_length(conv_ids, 1), 0));

  select count(*) into n from sales where contact_id = any (fam); counts := counts || jsonb_build_object('vendas_preservadas_sem_contato', n);

  -- Questionários: respostas (levam valores e aceites junto), depois os envios.
  delete from questionnaire_responses where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('questionarios_respostas', n);
  delete from questionnaire_assignments where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('questionarios_envios', n);
  -- Pesquisas identificadas: as respostas só se ligam ao contato pelo convite.
  delete from survey_responses where invite_id in (select id from survey_invites where contact_id = any (fam));
  get diagnostics n = row_count; counts := counts || jsonb_build_object('pesquisas_respostas', n);
  delete from survey_invites where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('pesquisas_convites', n);
  -- NPS.
  delete from nps_responses where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('nps_respostas', n);
  delete from nps_invites where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('nps_convites', n);
  -- Agenda, tarefas, execuções e e-mails.
  delete from crm_tasks where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('tarefas', n);
  delete from appointments where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('agendamentos', n);
  delete from automation_runs where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('execucoes', n);
  delete from email_individual_sends where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('emails_individuais', n);
  -- Indicações: como indicado, como indicador (leva as indicações e recompensas ligadas a ele) e recompensas dele.
  delete from referral_rewards where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('recompensas', n);
  delete from referrals where referred_contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('indicacoes_como_indicado', n);
  delete from referrers where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('indicador', n);
  -- Memória da IA, identidades de canal e registros de resolução e de mesclagem (o snapshot guarda o cadastro inteiro do duplicado).
  delete from contact_memory where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('memoria', n);
  delete from contact_identities where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('identidades', n);
  delete from contact_resolution_log where contact_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('resolucao', n);
  delete from contact_merge_log where survivor_id = any (fam) or duplicate_id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('mesclagens', n);

  delete from contacts where id = any (fam); get diagnostics n = row_count; counts := counts || jsonb_build_object('cadastros', n);

  -- Fotos que não são mais usadas por nenhum cadastro (na mesclagem, o cadastro que fica pode ter herdado a foto do duplicado).
  paths := array(select p from unnest(paths) p where not exists (select 1 from contacts x where x.photo_path = p));

  insert into contact_deletion_log (client_id, contact_id, deleted_by_user_id, deleted_by_name, result)
  values (c.client_id, target, auth.uid(), uname, counts || jsonb_build_object('arquivos_a_remover', coalesce(array_length(paths, 1), 0)))
  returning id into log_id;

  return jsonb_build_object('log_id', log_id, 'storage_paths', to_jsonb(paths), 'result', counts);
end $$;
revoke execute on function public.delete_contact(uuid) from public, anon;
grant execute on function public.delete_contact(uuid) to authenticated, service_role;

-- 5) A exclusão passa a ter um caminho só: a função acima. DELETE e TRUNCATE direto em contacts saem de anon e authenticated
--    (a mesclagem é SECURITY DEFINER do dono da tabela e o servidor usa service_role; nenhum deles depende destes privilégios).
revoke delete, truncate on public.contacts from anon, authenticated;
