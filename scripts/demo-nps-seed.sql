-- Dados FICTÍCIOS de Satisfação (NPS) para a empresa de exemplo (slug studio-exemplo, clients.demo = true),
-- pensados pra Visão geral do NPS reproduzir o protótipo (academia "Studio Recovery") e pra todo período do
-- filtro (7 dias … ano anterior, e a comparação com o período anterior) ter dados diferentes: 24 meses de
-- histórico (desde o 1º dia do mês, 24 meses atrás), NPS subindo com altos e baixos, volume crescendo (menos aos
-- domingos), ~930 respostas nos últimos 30 dias, taxa de resposta ~6,5% agora e maior no passado, pontos de
-- contato com tendências diferentes, 3 detratores ainda sem retorno, e uma pesquisa identificada com pergunta
-- nps (convites + respostas ao longo dos 24 meses) que também entra na Visão geral. Nada aqui é hardcode de tela: tudo entra nas tabelas de
-- sempre (nps_responses, nps_answers, nps_touchpoints, automation_runs, surveys) e a tela calcula como calcula
-- pra qualquer empresa.
--
-- Rodar:  node scripts/sql.mjs --file scripts/demo-nps-seed.sql   (pode rodar de novo: começa pelo reset)
-- Desfazer: node scripts/sql.mjs --file scripts/demo-nps-reset.sql
--
-- Identificação das linhas criadas aqui (é isso que o reset apaga, e nada além disso):
--   nps_responses   id = md5('naya-seed-nps-r-' || n)::uuid      (nps_answers somem junto, on delete cascade)
--   nps_touchpoints id = md5('naya-seed-nps-tp-' || n)::uuid
--   automation_runs reason = 'seed-nps-demo'
--   surveys         id = md5('naya-seed-nps-survey-1')::uuid e md5('naya-seed-nps-survey-2')::uuid
--                   (perguntas, convites, respostas e notas da pesquisa somem junto, on delete cascade)
-- Efeitos fora dessas linhas (o reset desfaz o 1º; o 2º só volta rodando scripts/demo-seed.sql):
--   1. os pontos de contato que já existiam na empresa de exemplo ficam inativos (senão a Visão geral mistura
--      os pontos de estética do demo-seed com os de academia do protótipo);
--   2. as avaliações NPS que o demo-seed.sql tinha criado (também fictícias) são apagadas, pelo mesmo motivo.

do $$
declare
  c uuid;
  auto uuid;
  people uuid[];
  tp_names text[] := array['Limpeza e higienização', 'Atendimento da recepção', 'Atendimento do professor', 'Equipamentos', 'Vestiários', 'Manutenção'];
  tp_kinds text[] := array['ambiente', 'pessoa', 'pessoa', 'ambiente', 'ambiente', 'ambiente'];
  tp_avg numeric[] := array[9.1, 8.6, 7.8, 7.4, 6.1, 5.2];
  -- Quanto cada ponto mudou ao longo dos 24 meses (nota de hoje − nota lá no começo): uns melhoraram, Equipamentos piorou.
  tp_slope numeric[] := array[0.8, 0.4, 1.6, -1.4, 2.4, 1.8];
  s2 uuid := md5('naya-seed-nps-survey-2')::uuid;
  q_geral uuid; q_prof uuid; q_txt uuid; inv uuid; sresp uuid; inv_seq int := 0; per_day_inv int; ch text;
  tps uuid[] := '{}';
  promo_comments text[] := array['Adoro o professor Vinícius, só isso já vale', 'Ambiente limpo e equipe atenciosa', 'Melhor academia do bairro', 'As aulas de funcional são ótimas', 'Recepção sempre simpática', 'Voltei a treinar com prazer'];
  neutral_comments text[] := array['Poderia ter aula aos sábados', 'Gostaria de mais horários de Pilates', 'Fila no armário em horário de pico', 'Às vezes falta toalha no vestiário'];
  detractor_comments text[] := array['App trava toda vez que tento remarcar', 'Ar-condicionado da sala 2 não funciona', 'Fila enorme no armário, sempre', 'Esteira quebrada há semanas', 'Vestiário masculino sem água quente'];
  channels text[] := array['whatsapp', 'whatsapp', 'whatsapp', 'whatsapp', 'whatsapp', 'whatsapp', 'telegram', 'telegram', 'instagram', 'site'];
  tz text := 'America/Sao_Paulo';
  today timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  first_day timestamptz := date_trunc('month', (now() at time zone 'America/Sao_Paulo') - interval '24 months') at time zone 'America/Sao_Paulo';
  total_days int;
  d int; k int; per_day int; seq int := 0; run_seq int := 0;
  frac numeric; target numeric; p numeric; dt numeric; r numeric;
  sc int; at timestamptz; rid uuid; cmt text; replied timestamptz; per_day_runs int; rate numeric;
begin
  select id into c from clients where slug = 'studio-exemplo' and demo;
  if c is null then
    raise exception 'Empresa de exemplo (studio-exemplo, demo = true) não encontrada — nada foi alterado.';
  end if;
  perform setseed(0.42); -- mesmos números a cada execução no mesmo dia

  -- Reset das linhas deste seed (mesma lógica de demo-nps-reset.sql) + avaliações do demo-seed (ver cabeçalho).
  delete from automation_runs where client_id = c and reason = 'seed-nps-demo';
  delete from surveys where client_id = c and id in (md5('naya-seed-nps-survey-1')::uuid, s2);
  delete from nps_responses where client_id = c;
  delete from nps_touchpoints where client_id = c and id in (select md5('naya-seed-nps-tp-' || g)::uuid from generate_series(1, 6) g);
  update nps_touchpoints set active = false where client_id = c;

  select array_agg(id order by created_at, id) into people from contacts where client_id = c and opted_out_at is null;
  if coalesce(array_length(people, 1), 0) = 0 then
    raise exception 'A empresa de exemplo não tem contatos — rode scripts/demo-seed.sql antes.';
  end if;
  select id into auto from automations where client_id = c and kind = 'nps' limit 1;

  -- Pontos de contato da academia (os do protótipo), depois dos que já existiam na ordem.
  for k in 1 .. 6 loop
    insert into nps_touchpoints (id, client_id, name, kind, asks_professional, sort, active)
    values (md5('naya-seed-nps-tp-' || k)::uuid, c, tp_names[k], tp_kinds[k], false, 100 + k, true);
    tps := tps || md5('naya-seed-nps-tp-' || k)::uuid;
  end loop;

  -- Respostas: um dia por vez, do 1º dia de 24 meses atrás até hoje. O NPS-alvo sobe de ~+20 a ~+61 (curva que
  -- acelera no fim, com uma onda de algumas semanas e ruído por dia), o volume sobe de ~7 a ~33 respostas por
  -- dia (domingo tem bem menos), e Neutros ficam perto de 22%.
  total_days := extract(day from today - first_day)::int;
  for d in 0 .. total_days loop
    frac := d::numeric / greatest(total_days, 1);
    per_day := greatest(1, round((7 + 26 * power(frac, 2.5) + (random() - 0.5) * 5)
      * case when extract(dow from first_day + d * interval '1 day') = 0 then 0.55 else 1 end));
    for k in 1 .. per_day loop
      at := first_day + d * interval '1 day' + interval '7 hours' + random() * interval '14 hours';
      continue when at > now() - interval '5 minutes';
      seq := seq + 1;
      target := 0.20 + 0.41 * power(frac, 1.5) + 0.06 * sin(d / 23.0) + (random() - 0.5) * 0.06;
      p := (0.78 + target) / 2; dt := (0.78 - target) / 2;
      r := random();
      sc := case
        when r < p then case when random() < 0.62 then 10 else 9 end
        when r < 1 - dt then case when random() < 0.55 then 8 else 7 end
        else (array[6, 6, 6, 5, 5, 4, 3, 2, 1, 0])[1 + floor(random() * 10)::int]
      end;
      cmt := case when random() < 0.3 then
        case when sc >= 9 then promo_comments[1 + floor(random() * array_length(promo_comments, 1))::int]
             when sc >= 7 then neutral_comments[1 + floor(random() * array_length(neutral_comments, 1))::int]
             else detractor_comments[1 + floor(random() * array_length(detractor_comments, 1))::int] end
      end;
      -- A equipe já deu retorno à grande maioria dos detratores (os 3 mais recentes ficam pendentes, abaixo).
      replied := case when sc <= 6 then least(at + (2 + random() * 28) * interval '1 hour', now()) end;
      rid := md5('naya-seed-nps-r-' || seq)::uuid;
      insert into nps_responses (id, client_id, contact_id, score, comment, created_at, channel,
        review_requested_at, review_clicked_at, reply_text, reply_channel, replied_at, replied_by_name)
      values (rid, c, people[1 + (seq % array_length(people, 1))], sc, cmt, at,
        channels[1 + floor(random() * array_length(channels, 1))::int],
        case when sc >= 9 and random() < 0.75 then at + interval '1 minute' end,
        case when sc >= 9 and random() < 0.35 then at + interval '10 minutes' end,
        case when replied is not null then 'Oi! Obrigado por avisar, já estamos resolvendo. Conta com a gente.' end,
        case when replied is not null then 'whatsapp' end,
        replied,
        case when replied is not null then 'Equipe Studio Recovery' end);
      -- ~65% respondem também os pontos de contato; a nota de cada ponto acompanha um pouco a nota geral.
      if random() < 0.65 then
        insert into nps_answers (client_id, response_id, touchpoint_id, label, score)
        select c, rid, tps[g], tp_names[g],
          greatest(0, least(10, round(tp_avg[g] + (frac - 1) * tp_slope[g] + (random() - 0.5) * 3 + (sc - 8.3) * 0.3)))::int
        from generate_series(1, 6) g
        where random() < 0.9; -- nem todo mundo responde todos os pontos
      end if;
    end loop;
  end loop;

  -- Detratores sem retorno: só os 3 mais recentes (alimentam a faixa "precisam de atenção").
  update nps_responses set reply_text = null, reply_channel = null, replied_at = null, replied_by_name = null
  where id in (select id from nps_responses where client_id = c and score <= 6 order by created_at desc limit 3);

  -- Pesquisas enviadas (automation_runs kind nps, status 'enviado') — base da "Taxa de resposta". Em todos os
  -- dias com resposta: ~6,5% nos últimos 30 dias, ~5,7% nos 30 anteriores, e mais alta quanto mais antigo
  -- (menos envios lá atrás), oscilando por mês. Status 'enviado' é final: nenhum worker pega essas linhas, nada é
  -- enviado de verdade. step é único por linha só pra respeitar o índice único (automation, contato,
  -- agendamento, step) — não tem significado de etapa aqui.
  if auto is not null then
    for d in 0 .. total_days loop
      rate := case when d < 30 then 0.065 when d < 60 then 0.057
        else 0.07 + 0.10 * least(1, (d - 60) / 400.0) + 0.015 * sin(d / 30.0) end;
      select round(count(*) / rate) into per_day_runs from nps_responses
      where client_id = c and created_at >= today - d * interval '1 day' and created_at < today - (d - 1) * interval '1 day';
      insert into automation_runs (client_id, automation_id, contact_id, step, due_at, status, sent_at, reason, created_at)
      select c, auto, people[1 + ((run_seq + g) % array_length(people, 1))], 100000 + run_seq + g, t, 'enviado', t, 'seed-nps-demo', t
      from (
        select g, least(today - d * interval '1 day' + interval '7 hours' + random() * interval '14 hours', now() - interval '10 minutes') as t
        from generate_series(1, per_day_runs) g
      ) x;
      run_seq := run_seq + per_day_runs;
    end loop;
  end if;

  -- Pesquisa identificada com pergunta nps (nota geral) + nps do professor (ponto de contato) + texto: convites
  -- (survey_invites) quase todo dia nos 24 meses, ~55% respondidos. Essas respostas entram na Visão geral do NPS
  -- (nps_report junta pesquisas com pergunta nps); a nota fica um pouco abaixo do NPS tradicional do mesmo dia.
  insert into surveys (id, client_id, name, description, mode, status, created_by_name, created_at)
  values (s2, c, 'Satisfação mensal dos alunos', 'Duas perguntas rápidas sobre a sua experiência no Studio.',
    'identificada', 'ativa', 'Equipe Studio Recovery', first_day);
  insert into survey_questions (survey_id, client_id, type, text, required, sort, touchpoint_id) values
    (s2, c, 'nps', 'De 0 a 10, quanto você recomendaria o Studio Recovery a um amigo?', true, 0, null),
    (s2, c, 'nps', 'De 0 a 10, como foi o atendimento do seu professor?', false, 1, md5('naya-seed-nps-tp-3')::uuid),
    (s2, c, 'texto_aberto', 'Quer contar algo pra gente?', false, 2, null);
  select id into q_geral from survey_questions where survey_id = s2 and sort = 0;
  select id into q_prof from survey_questions where survey_id = s2 and sort = 1;
  select id into q_txt from survey_questions where survey_id = s2 and sort = 2;
  for d in 0 .. total_days loop
    frac := d::numeric / greatest(total_days, 1);
    per_day_inv := floor(random() * 4)::int; -- 0 a 3 convites por dia
    for k in 1 .. per_day_inv loop
      at := first_day + d * interval '1 day' + interval '9 hours' + random() * interval '10 hours';
      continue when at > now() - interval '30 minutes';
      inv_seq := inv_seq + 1;
      inv := md5('naya-seed-nps-si-' || inv_seq)::uuid;
      ch := (array['whatsapp', 'whatsapp', 'whatsapp', 'telegram'])[1 + floor(random() * 4)::int];
      insert into survey_invites (id, survey_id, client_id, contact_id, channel, created_by_name, created_at)
      values (inv, s2, c, people[1 + (inv_seq % array_length(people, 1))], ch, 'Equipe Studio Recovery', at);
      if random() < 0.55 then
        target := 0.12 + 0.41 * power(frac, 1.5) + 0.06 * sin(d / 23.0);
        p := (0.78 + target) / 2; dt := (0.78 - target) / 2;
        r := random();
        sc := case when r < p then case when random() < 0.6 then 10 else 9 end
                   when r < 1 - dt then case when random() < 0.5 then 8 else 7 end
                   else (array[6, 6, 5, 5, 4, 3, 2, 0])[1 + floor(random() * 8)::int] end;
        sresp := md5('naya-seed-nps-sr-' || inv_seq)::uuid;
        insert into survey_responses (id, survey_id, client_id, invite_id, created_at)
        values (sresp, s2, c, inv, least(at + (5 + random() * 600) * interval '1 minute', now()));
        update survey_invites set answered_at = least(at + interval '5 minutes', now()), response_id = sresp where id = inv;
        insert into survey_answers (response_id, question_id, client_id, value)
        values (sresp, q_geral, c, jsonb_build_object('score', sc));
        if random() < 0.8 then
          insert into survey_answers (response_id, question_id, client_id, value)
          values (sresp, q_prof, c, jsonb_build_object('score', greatest(0, least(10, round(7.0 + (frac - 1) * 1.6 + (random() - 0.5) * 3 + (sc - 8) * 0.4)))::int));
        end if;
        if random() < 0.25 then
          insert into survey_answers (response_id, question_id, client_id, value)
          values (sresp, q_txt, c, jsonb_build_object('text', case when sc >= 9 then promo_comments[1 + floor(random() * array_length(promo_comments, 1))::int]
            when sc >= 7 then neutral_comments[1 + floor(random() * array_length(neutral_comments, 1))::int]
            else detractor_comments[1 + floor(random() * array_length(detractor_comments, 1))::int] end));
        end if;
      end if;
    end loop;
  end loop;

  -- Uma pesquisa ativa a mais, como na lista do protótipo ("Avaliação dos vestiários", anônima, até 200 respostas).
  insert into surveys (id, client_id, name, description, mode, status, max_responses, created_by_name, created_at)
  values (md5('naya-seed-nps-survey-1')::uuid, c, 'Avaliação dos vestiários', 'Queremos melhorar os vestiários — leva 30 segundos.',
    'anonima', 'ativa', 200, 'Equipe Studio Recovery', now() - interval '14 days');
  insert into survey_questions (survey_id, client_id, type, text, required, sort, touchpoint_id) values
    (md5('naya-seed-nps-survey-1')::uuid, c, 'escala_1_5', 'De 1 a 5, como você avalia nossos vestiários?', true, 0, md5('naya-seed-nps-tp-5')::uuid),
    (md5('naya-seed-nps-survey-1')::uuid, c, 'texto_aberto', 'O que podemos melhorar nos vestiários?', false, 1, null);
end $$;

-- Conferência: o mesmo relatório que a Visão geral usa, nos últimos 30 dias.
select r->>'nps' as nps, r->>'responses' as respostas, r->>'sent' as enviadas, r->>'response_rate' as taxa,
  r->>'promoters_rate' as promotores, r->>'passives_rate' as neutros, r->>'detractors_rate' as detratores,
  r->>'unanswered_detractors' as sem_retorno
from (select public.nps_report(c.id,
  (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') - interval '29 days',
  (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo') + interval '1 day') as r
  from clients c where c.slug = 'studio-exemplo') x;
