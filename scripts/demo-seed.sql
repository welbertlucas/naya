-- Dados de demonstração: "Studio Exemplo" (estética). Pode rodar de novo: apaga e recria a empresa de exemplo.
-- node scripts/sql.mjs --file scripts/demo-seed.sql
-- Todas as datas são relativas a "agora", para a demonstração parecer sempre atual.

do $$
declare
  c uuid; wa uuid; ig uuid; st uuid; tg uuid;
  pros uuid[]; ana uuid; bru uuid; car uuid;
  o_limp uuid; o_peel uuid; o_dren uuid; o_mass uuid; o_sobr uuid; o_aval uuid;
  ad1 uuid; ad2 uuid;
  tz text := 'America/Sao_Paulo';
  today timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  names text[] := array['Carla Mendes','Juliana Rocha','Patrícia Lima','Fernanda Alves','Beatriz Costa','Camila Souza','Larissa Martins','Amanda Ribeiro',
    'Gabriela Nunes','Renata Dias','Mariana Castro','Aline Ferreira','Tatiane Gomes','Priscila Barros','Vanessa Moura','Luciana Pires',
    'Débora Cardoso','Natália Teixeira','Bianca Freitas','Cristina Araújo','Simone Batista','Elaine Correia','Rafaela Monteiro','Sabrina Lopes',
    'Letícia Vieira','Michele Santos','Paula Carvalho','Adriana Melo','Roberta Pinto','Isabela Duarte','Marcos Oliveira','Thiago Farias',
    'Rodrigo Almeida','Bruno Tavares','Eduardo Reis','Helena Prado','Sofia Rangel','Lívia Campos','Yasmin Queiroz','Joana Siqueira'];
  -- Roteiros de conversa: cada linha é "autor|texto". {n} = primeiro nome.
  threads text[][] := array[
    array['contato|Oi! Quanto custa a limpeza de pele?','ia|Oi, {n}! Tudo bem? 😊 A limpeza de pele completa custa R$ 180 e dura cerca de 1 hora. Quer que eu veja um horário para você?','contato|Quero sim, tem sábado de manhã?','ia|Tenho sábado às 9h ou às 10h30 com a Ana. Qual prefere?','contato|9h','ia|Prontinho! Limpeza de pele marcada para sábado às 9h com a Ana. Vou te mandar um lembrete na véspera. Até lá! ✨'],
    array['contato|Vocês aceitam Pix?','ia|Aceitamos sim! Pix, cartão de crédito em até 3x sem juros e débito. Posso ajudar em mais alguma coisa?','contato|Só isso, obrigada!','ia|Imagina! Qualquer coisa é só chamar. 💜','',''],
    array['contato|Oi, tenho rosácea, posso fazer peeling?','ia|Oi, {n}! Como envolve a saúde da sua pele, prefiro que a nossa esteticista responda com cuidado. Já avisei a equipe e alguém te responde em breve, tá bom?','sistema|Transferido para a equipe. Resumo: cliente com rosácea pergunta se pode fazer peeling.','contato|Ok, aguardo','',''],
    array['contato|Onde vocês ficam?','ia|Ficamos na Rua das Flores, 123, sala 4, Vila Mariana, São Paulo (pertinho do metrô Ana Rosa). Tem estacionamento conveniado na esquina. 🚗','contato|Perfeito, obrigada','','',''],
    array['contato|Vi o anúncio da drenagem, ainda tá na promoção?','ia|Tá sim! A drenagem linfática sai por R$ 129 (de R$ 150) até o fim do mês. A sessão dura 1 hora. Quer agendar?','contato|Vou ver minha agenda e te falo','ia|Combinado! Se quiser, posso segurar um horário para você. É só me chamar. 😊','',''],
    array['contato|Preciso remarcar meu horário de amanhã','ia|Sem problema, {n}! Tenho quinta às 14h ou sexta às 16h. Qual fica melhor?','contato|Sexta','ia|Remarcado para sexta às 16h. Obrigada por avisar com antecedência! 💜','',''],
    array['contato|Queria fazer um pacote de 10 massagens, tem desconto?','ia|Que legal! Para pacotes, a nossa equipe monta uma proposta especial. Vou chamar alguém para falar com você.','sistema|Transferido para a equipe. Resumo: quer pacote de 10 massagens e pergunta sobre desconto.','equipe|Oi, {n}, aqui é a Juliana! Para 10 sessões fazemos R$ 1.350 (10% de desconto). Posso reservar?','contato|Pode sim!','equipe|Reservado! Te espero na primeira sessão. 💜'],
    array['contato|Que horas vocês abrem no sábado?','ia|No sábado atendemos das 9h às 14h. De segunda a sexta, das 9h às 19h. 😊','contato|Obrigada!','','','']
  ];
  kinds text[] := array['whatsapp','instagram','site','telegram'];
  chans uuid[];
  eligible uuid[] := '{}';
  offers uuid[]; prices numeric[];
  ch int; i int; j int; t int; d int; p int; k int := 0;
  ct uuid; cv uuid; ap uuid; first text; line text; author text; body text;
  at timestamptz; last_at timestamptz; created timestamptz; st_code text; ad uuid; kind text;
  status text; start_at timestamptz; o int; phone text; au_nps uuid; sc int; is_sat boolean;
  u_ju uuid := md5('naya-demo-juliana')::uuid; u_ma uuid := md5('naya-demo-marcos')::uuid; u_be uuid := md5('naya-demo-beatriz')::uuid;
  d_rec uuid; d_com uuid; d_est uuid; hand_at timestamptz; prog uuid; refr uuid; n int := 0; rec record; ref_ids uuid[] := '{}';
  keep_members jsonb; keep_roles jsonb; keep_departments jsonb; keep_invites jsonb;
begin
  -- Quem já tinha acesso à empresa de exemplo continua com acesso depois de recriar.
  select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.name, 'email', m.email, 'owner', coalesce(r.is_owner, false), 'role', r.name)), '[]')
    into keep_members
  from members m join clients cl on cl.id = m.client_id left join roles r on r.id = m.role_id where cl.slug = 'studio-exemplo';
  -- Perfis, setores e links de convite criados por quem usa a empresa de exemplo também voltam depois de recriar.
  select coalesce(jsonb_agg(jsonb_build_object('name', r.name, 'description', r.description, 'perms', r.perms, 'owner', r.is_owner)), '[]') into keep_roles
  from roles r join clients cl on cl.id = r.client_id where cl.slug = 'studio-exemplo';
  select coalesce(jsonb_agg(d9.name), '[]') into keep_departments
  from departments d9 join clients cl on cl.id = d9.client_id where cl.slug = 'studio-exemplo';
  select coalesce(jsonb_agg(jsonb_build_object('token', iv.token, 'role', r.name, 'expires_at', iv.expires_at, 'used_at', iv.used_at, 'label', iv.label,
      'max_uses', iv.max_uses, 'uses', iv.uses, 'active', iv.active, 'created_by_name', iv.created_by_name, 'created_at', iv.created_at)), '[]') into keep_invites
  from invites iv join clients cl on cl.id = iv.client_id left join roles r on r.id = iv.role_id where cl.slug = 'studio-exemplo';
  delete from clients where slug = 'studio-exemplo';
  insert into clients (slug, name, segment, demo, plan) values ('studio-exemplo', 'Studio Exemplo', 'estetica', true, 'completo') returning id into c;

  -- Perfis: os padrões recebem as permissões que foram ajustadas; os criados à mão voltam.
  insert into roles (client_id, name, description, perms, is_owner)
  select c, x ->> 'name', x ->> 'description', array(select jsonb_array_elements_text(x -> 'perms')), (x ->> 'owner')::boolean
  from jsonb_array_elements(keep_roles) x
  on conflict (client_id, name) do update set perms = excluded.perms, description = coalesce(excluded.description, roles.description);

  update client_settings set assistant_name = 'Naya', booking_days = '{1,2,3,4,5,6}', booking_open = '09:00', booking_close = '19:00',
    booking_enabled = true, deposit_enabled = false,
    google_review_url = 'https://g.page/r/studio-exemplo/review', review_min_score = 9, agenda_view = 'semana'
  where client_id = c;
  update clients set city = 'São Paulo, SP', cnpj = '11222333000181', cep = '04101000', street = 'Rua das Flores', street_number = '123',
    complement = 'Sala 4', neighborhood = 'Vila Mariana', phone = '1134567890', email = 'contato@studioexemplo.com.br', opened_on = '2019-03-15'
  where id = c;

  -- Equipe de exemplo (sem senha, não entra no painel): três atendentes em setores diferentes.
  insert into auth.users (id, email, raw_user_meta_data) values
    (u_ju, 'juliana.demo@naya.invalid', '{"full_name":"Juliana (recepção)"}'),
    (u_ma, 'marcos.demo@naya.invalid', '{"full_name":"Marcos (comercial)"}'),
    (u_be, 'beatriz.demo@naya.invalid', '{"full_name":"Beatriz (esteticista)"}')
  on conflict (id) do nothing;
  insert into departments (client_id, name) values (c, 'Recepção') returning id into d_rec;
  insert into departments (client_id, name) values (c, 'Comercial') returning id into d_com;
  insert into departments (client_id, name) values (c, 'Estética') returning id into d_est;
  insert into members (client_id, user_id, role_id, name, department_id) values
    (c, u_ju, (select id from roles where client_id = c and name = 'Recepção'), 'Juliana (recepção)', d_rec),
    (c, u_ma, (select id from roles where client_id = c and name = 'Atendente'), 'Marcos (comercial)', d_com),
    (c, u_be, (select id from roles where client_id = c and name = 'Atendente'), 'Beatriz (esteticista)', d_est);

  -- Chat da equipe: algumas mensagens de exemplo no grupo Geral e no da Recepção (trocadas entre colaboradores).
  insert into team_messages (client_id, room_id, user_id, author_name, body, created_at)
  select c, r.id, x.u, x.n, x.b, now() - x.ago from team_rooms r cross join (values
    (u_ju, 'Juliana (recepção)', 'Bom dia, pessoal! Hoje a agenda da manhã está cheia, chegando cedo ajuda muito 🙏', interval '3 hours'),
    (u_be, 'Beatriz (esteticista)', 'Bom dia! Vou precisar de 10 minutos a mais na limpeza das 10h.', interval '2 hours 50 minutes'),
    (u_ma, 'Marcos (comercial)', 'Lembrete: promoção da drenagem vai até o fim do mês. Se alguém perguntar, é R$ 129.', interval '1 hour')
  ) as x(u, n, b, ago) where r.client_id = c and r.is_general;
  insert into team_messages (client_id, room_id, user_id, author_name, body, created_at)
  select c, r.id, u_ju, 'Juliana (recepção)', 'A Fernanda ligou pedindo para remarcar sexta. Alguém consegue ver um horário à tarde?', now() - interval '40 minutes'
  from team_rooms r where r.client_id = c and r.department_id = d_rec;

  insert into channels (client_id, kind, name, external_id, status) values (c, 'whatsapp', 'WhatsApp (exemplo)', 'demo-wa-' || c, 'conectado') returning id into wa;
  insert into channels (client_id, kind, name, external_id, status) values (c, 'instagram', '@studioexemplo', 'demo-ig-' || c, 'conectado') returning id into ig;
  insert into channels (client_id, kind, name, external_id, status, settings) values (c, 'site', 'Chat do site', 'demo-site-' || c, 'conectado', '{"color":"#5b2a86"}') returning id into st;
  insert into channels (client_id, kind, name, external_id, status) values (c, 'telegram', 'Telegram (exemplo)', 'demo-tg-' || c, 'conectado') returning id into tg;
  chans := array[wa, ig, st, tg];

  insert into professionals (client_id, name, role) values (c, 'Ana', 'Esteticista') returning id into ana;
  insert into professionals (client_id, name, role) values (c, 'Bruna', 'Massoterapeuta') returning id into bru;
  insert into professionals (client_id, name, role) values (c, 'Carol', 'Designer de sobrancelhas') returning id into car;
  pros := array[ana, bru, car];

  insert into offerings (client_id, name, kind, description, duration_min, price, sort) values (c, 'Limpeza de pele', 'procedimento', 'Limpeza completa com extração e máscara calmante.', 60, 180, 1) returning id into o_limp;
  insert into offerings (client_id, name, kind, description, duration_min, price, sort) values (c, 'Peeling de diamante', 'procedimento', 'Renovação da pele sem agulhas.', 45, 250, 2) returning id into o_peel;
  insert into offerings (client_id, name, kind, description, duration_min, price, promo_price, promo_until, sort) values (c, 'Drenagem linfática', 'servico', 'Sessão de 1 hora.', 60, 150, 129, (today + interval '30 days')::date, 3) returning id into o_dren;
  insert into offerings (client_id, name, kind, description, duration_min, price, sort) values (c, 'Massagem relaxante', 'servico', 'Com óleos aromáticos.', 60, 160, 4) returning id into o_mass;
  insert into offerings (client_id, name, kind, description, duration_min, price, sort) values (c, 'Design de sobrancelhas', 'servico', 'Com henna opcional.', 30, 60, 5) returning id into o_sobr;
  insert into offerings (client_id, name, kind, description, duration_min, price, sort) values (c, 'Avaliação de pele', 'consulta', 'Gratuita, para indicar o melhor tratamento.', 30, 0, 6) returning id into o_aval;
  insert into professional_offerings (client_id, professional_id, offering_id) values
    (c, ana, o_limp), (c, ana, o_peel), (c, ana, o_aval), (c, bru, o_dren), (c, bru, o_mass), (c, car, o_sobr);

  -- Cérebro: questionário (algumas respostas faltam de propósito, para aparecer nos próximos passos).
  insert into brain_items (client_id, layer, key, question, answer, source) values
    (c, 'identity', 'sobre', 'O que a empresa faz?', 'Studio de estética facial e corporal na Vila Mariana, desde 2019. Limpeza de pele, peeling, drenagem, massagem e sobrancelhas.', 'interview'),
    (c, 'identity', 'publico', 'Quem são os clientes?', 'Mulheres de 25 a 50 anos, muitas vêm por indicação e pelo Instagram.', 'interview'),
    (c, 'operations', 'endereco', 'Onde fica e como chegar?', 'Rua das Flores, 123, sala 4, Vila Mariana, São Paulo. Perto do metrô Ana Rosa. Estacionamento conveniado na esquina.', 'interview'),
    (c, 'operations', 'horarios', 'Horário de funcionamento', 'Segunda a sexta, 9h às 19h. Sábado, 9h às 14h. Fechado domingo e feriados.', 'interview'),
    (c, 'operations', 'contatos', 'Contatos e redes', 'WhatsApp (11) 98765-4321, Instagram @studioexemplo, site studioexemplo.com.br.', 'interview'),
    (c, 'voice', 'nome_ia', 'Como a IA se apresenta?', 'Naya, do Studio Exemplo.', 'interview'),
    (c, 'voice', 'tom', 'Tom de voz', 'Leve e acolhedor, trata por você, frases curtas, pode usar emoji com moderação (😊 💜 ✨).', 'interview'),
    (c, 'voice', 'evitar', 'Palavras e promessas proibidas', 'Nunca usar “garantido”, “milagre” ou falar de outros estúdios.', 'interview'),
    (c, 'operations', 'como_agendar', 'Como funciona o agendamento?', 'Pelo WhatsApp, Instagram ou site, com pelo menos 2 horas de antecedência. Peeling precisa de avaliação antes (gratuita).', 'interview'),
    (c, 'operations', 'pagamento', 'Formas de pagamento', 'Pix, cartão de crédito em até 3x sem juros e débito.', 'interview'),
    (c, 'policy', 'cancelamento', 'Cancelamento e remarcação', 'Cancelamento ou remarcação sem custo com 24h de antecedência. Com menos tempo, pedimos que avise assim que puder para liberarmos o horário.', 'interview'),
    (c, 'policy', 'atraso', 'Atrasos e faltas', 'Tolerância de 15 minutos. Depois disso o horário pode ser reduzido ou remarcado.', 'interview'),
    (c, 'limit', 'nunca', 'O que a IA nunca deve fazer ou dizer', 'Nunca prometer resultado, nunca fazer diagnóstico, nunca dar desconto fora da tabela.', 'interview'),
    (c, 'limit', 'transferir', 'Quando passar para uma pessoa', 'Dúvidas sobre doenças de pele, gravidez ou medicamentos, reclamações e pedidos de pacote vão para a equipe.', 'interview');
  insert into brain_items (client_id, layer, question, answer, source) values
    (c, 'faq', 'Vocês aceitam Pix?', 'Aceitamos Pix, cartão de crédito em até 3x sem juros e débito.', 'manual'),
    (c, 'faq', 'Tem estacionamento?', 'Temos estacionamento conveniado na esquina, com 1 hora grátis.', 'manual'),
    (c, 'faq', 'Grávida pode fazer drenagem?', 'Essa pergunta é respondida pela nossa esteticista. Vou chamar a equipe.', 'manual'),
    (c, 'faq', 'Quanto tempo dura a limpeza de pele?', 'Cerca de 1 hora.', 'suggested'),
    (c, 'faq', 'Precisa ir de rosto limpo?', 'Não precisa, nós fazemos a higienização antes.', 'suggested'),
    (c, 'faq', 'Atendem homens?', 'Atendemos sim, todos os serviços.', 'manual'),
    (c, 'faq', 'Tem avaliação grátis?', 'Tem! A avaliação de pele é gratuita e leva 30 minutos.', 'manual'),
    (c, 'faq', 'Qual o endereço?', 'Rua das Flores, 123, sala 4, Vila Mariana, São Paulo.', 'manual');
  insert into brain_documents (client_id, name, kind, status, content, uploaded_by_name) values
    (c, 'Cuidados antes e depois.txt', 'texto', 'pronto', 'Antes da limpeza de pele: não usar ácidos 3 dias antes. Depois: evitar sol por 48h e usar protetor solar FPS 50. Drenagem: beber bastante água no dia.', 'Juliana (recepção)');
  insert into brain_pending (client_id, kind, question, suggested_answer, created_at) values
    (c, 'sem_resposta', 'Vocês fazem limpeza de pele em adolescente?', null, now() - interval '2 days'),
    (c, 'sem_resposta', 'Tem gift card para dar de presente?', null, now() - interval '1 day'),
    (c, 'sugestao_faq', 'Pode fazer drenagem depois de cirurgia?', 'Depende da liberação médica. A esteticista avalia caso a caso.', now() - interval '3 hours');

  insert into ads (client_id, external_id, name) values (c, 'demo-ad-1-' || c, 'Promo Drenagem Setembro') returning id into ad1;
  insert into ads (client_id, external_id, name) values (c, 'demo-ad-2-' || c, 'Limpeza de pele – Reels') returning id into ad2;

  insert into message_templates (client_id, name, category, body, status) values
    (c, 'Lembrete do horário', 'utilidade', 'Oi, {primeiro_nome}! Lembrete do seu horário de {servico} amanhã às {hora} com {profissional}. Responda 1 para confirmar ou 2 para remarcar.', 'aprovado'),
    (c, 'Retorno de quem faltou', 'utilidade', 'Oi, {primeiro_nome}! Sentimos sua falta hoje. Quer escolher um novo horário?', 'aprovado'),
    (c, 'Promoção da drenagem', 'marketing', 'Oi, {primeiro_nome}! A drenagem está com preço especial até o fim do mês. Quer agendar?', 'em_analise'),
    (c, 'Feliz aniversário', 'marketing', 'Feliz aniversário, {primeiro_nome}! 🎉 Este mês você tem 10% de desconto em qualquer serviço do {empresa}.', 'aprovado');
  update message_templates set purpose = case name when 'Lembrete do horário' then 'lembrete' when 'Retorno de quem faltou' then 'reativacao' when 'Feliz aniversário' then 'aniversario' else 'geral' end, updated_by = 'Modelo padrão'
  where client_id = c;
  insert into automations (client_id, kind, name, active, steps) values
    (c, 'confirmacao', 'Confirmação 24h antes', true, '[{"after_hours":-24,"text":"Oi, {nome}! Seu horário de {servico} é amanhã às {hora}. Confirma?"}]'),
    (c, 'lembrete', 'Lembrete 2h antes', true, '[{"after_hours":-2,"text":"Te esperamos às {hora}! 💜"}]'),
    (c, 'falta', 'Recuperação de falta', true, '[{"after_hours":3,"text":"Sentimos sua falta hoje. Quer remarcar?"}]'),
    (c, 'lead_sem_agendamento', 'Quem pediu preço e não agendou', true, '[{"after_hours":24,"text":"Oi, {nome}! Ficou alguma dúvida?"},{"after_hours":72,"text":"Ainda temos horários essa semana."},{"after_hours":168,"text":"Posso te ajudar a escolher um horário?"}]'),
    (c, 'nps', 'Pesquisa depois do atendimento', true, '[{"after_hours":3,"text":"De 0 a 10, quanto você recomendaria o Studio Exemplo?"}]');
  select a.id into au_nps from automations a where a.client_id = c and a.kind = 'nps';

  -- Contatos, identidades e conversas.
  for i in 1..array_length(names, 1) loop
    first := split_part(names[i], ' ', 1);
    t := ((i - 1) % 8) + 1;
    ch := (((i - 1) / 8) + (i - 1)) % 4 + 1;
    kind := kinds[ch];
    ad := case when t = 5 or i % 7 = 0 then ad1 when i % 6 = 0 then ad2 else null end;
    created := now() - make_interval(hours => (i * 26 + 5));
    last_at := now() - make_interval(hours => ((i * 7) % 200) + 3);
    if last_at < created then last_at := created + interval '10 minutes'; end if;
    phone := '5511' || '9' || lpad((81234000 + i * 137)::text, 8, '0');
    insert into contacts (client_id, name, phone, email, source, ad_id, tags, consent_at, consent_channel, last_message_at, created_at)
    values (c, names[i], case when kind in ('whatsapp', 'site') or i % 3 = 0 then phone end,
      case when kind = 'site' then lower(replace(translate(first, 'áéíóúâêôãõç', 'aeiouaeoaoc'), ' ', '')) || i || '@exemplo.com' end,
      case when ad is not null then 'anuncio' when i % 5 = 0 then 'indicacao' when kind = 'site' then 'site' else 'organico' end,
      ad, case when t = 5 then '{interessado}'::text[] else '{}' end, created, kind, last_at, created)
    returning id into ct;
    insert into contact_identities (client_id, contact_id, channel_kind, external_id)
    values (c, ct, kind, case kind when 'whatsapp' then phone when 'instagram' then '@' || lower(translate(first, 'áéíóúâêôãõç', 'aeiouaeoaoc')) || i when 'site' then 'visitante-' || i else 'tg-' || (700000 + i) end);

    insert into conversations (client_id, contact_id, channel_id, status, handoff_at, summary, window_expires_at, last_message_at, created_at)
    values (c, ct, chans[ch],
      case when t in (2, 4, 8) and i > 16 then 'encerrada' else 'ia' end,
      null,
      case t when 3 then 'Cliente com rosácea pergunta se pode fazer peeling.' when 7 then 'Quer pacote de 10 massagens e pergunta sobre desconto.' end,
      last_at + interval '24 hours', last_at, created)
    returning id into cv;

    at := last_at - interval '12 minutes';
    for j in 1..6 loop
      line := threads[t][j];
      exit when line is null or line = '';
      author := split_part(line, '|', 1);
      body := replace(substr(line, length(author) + 2), '{n}', first);
      -- A IA responde em segundos; a equipe, em minutos.
      at := at + case author when 'ia' then make_interval(secs => 6 + (i * 7) % 35) when 'sistema' then make_interval(secs => 2)
                              when 'equipe' then make_interval(mins => 4 + (i * 3) % 22) else make_interval(mins => 1 + (j % 3)) end;
      insert into messages (client_id, conversation_id, channel_id, direction, author, author_user, body, delivery_status, created_at)
      values (c, cv, chans[ch], case when author = 'contato' then 'in' else 'out' end, author, case when author = 'equipe' then case when ((i - 1) / 8) % 2 = 0 then u_ma else u_ju end end, body,
        case when author = 'contato' then 'enviada' else 'lida' end, at);
    end loop;
    update conversations set last_message_at = at where id = cv;
    -- Transferências: quando a IA passou para a equipe, quem assumiu e o setor; encerradas guardam quando.
    if t in (3, 7) then
      select m.created_at into hand_at from messages m where m.conversation_id = cv and m.author = 'sistema';
      update conversations set handoff_at = hand_at,
        department_id = case when t = 7 then d_com else d_est end,
        assignee = case when t = 7 then case when ((i - 1) / 8) % 2 = 0 then u_ma else u_ju end when i > 20 then u_be end,
        status = case when t = 7 then 'encerrada' else 'humano' end,
        closed_at = case when t = 7 then at + interval '12 minutes' end
      where id = cv;
    elsif t in (2, 4, 8) and i > 16 then
      update conversations set closed_at = at + interval '5 minutes' where id = cv;
    end if;
    update contacts set last_message_at = at where id = ct;

    if t not in (3, 5) then eligible := eligible || ct; end if;
    if t in (1, 6) then insert into contact_memory (client_id, contact_id, fact) values (c, ct, case when t = 1 then 'Prefere horários de sábado de manhã' else 'Costuma remarcar; confirmar na véspera' end); end if;
  end loop;

  -- Agenda: 30 dias para trás e 7 para frente, um atendimento por profissional por horário (sem domingo).
  offers := array[o_limp, o_peel, o_dren, o_mass, o_sobr, o_aval];
  prices := array[180, 250, 129, 160, 60, 0]::numeric[];
  for d in -30..7 loop
    continue when extract(dow from (today + make_interval(days => d)) at time zone tz) = 0;
    -- Sábado de manhã lota de verdade (bate com o que a Naya já diz no roteiro de conversa acima):
    -- sábado nunca folga horário e os 3 profissionais ficam concentrados às 9h/10h/11h.
    is_sat := extract(dow from (today + make_interval(days => d)) at time zone tz) = 6;
    for p in 1..3 loop
      continue when not is_sat and (d * 7 + p) % 3 = 0;
      k := k + 1;
      o := case p when 1 then (array[1, 2, 6])[(k % 3) + 1] when 2 then (array[3, 4])[(k % 2) + 1] else 5 end;
      start_at := today + make_interval(days => d, hours => case when is_sat then 8 + p else 9 + ((d + p * 3 + 30) % 8) end);
      status := case
        when start_at > now() then case when k % 3 = 0 then 'confirmado' else 'marcado' end
        when (d + p) % 11 = 0 then 'faltou'
        when (d + p) % 13 = 0 then 'cancelado'
        else 'compareceu' end;
      ct := eligible[(k % array_length(eligible, 1)) + 1];
      insert into appointments (client_id, contact_id, offering_id, professional_id, starts_at, ends_at, status, source, price, created_by_name, created_at)
      values (c, ct, offers[o], pros[p], start_at, start_at + make_interval(mins => (select duration_min from offerings where id = offers[o])),
        status, case when k % 4 = 0 then 'equipe' else 'ia' end, nullif(prices[o], 0), case when k % 4 = 0 then 'Juliana (recepção)' end, least(start_at - interval '3 days', now() - interval '1 hour'))
      returning id into ap;
      if status = 'compareceu' and prices[o] > 0 then
        insert into sales (client_id, contact_id, offering_id, appointment_id, ad_id, amount, sold_at, source)
        values (c, ct, offers[o], ap, (select ad_id from contacts where id = ct), prices[o], start_at + interval '1 hour', 'ia');
      end if;
      -- Pesquisa enviada depois de parte dos atendimentos; parte das pessoas responde.
      if status = 'compareceu' and k % 3 <> 1 and start_at + interval '3 hours' < now() then
        insert into automation_runs (client_id, automation_id, contact_id, appointment_id, due_at, status, sent_at)
        values (c, au_nps, ct, ap, start_at + interval '3 hours', 'enviado', start_at + interval '3 hours');
      end if;
      if status = 'compareceu' and k % 3 = 0 and start_at + interval '4 hours' < now() then
        sc := (array[10, 9, 10, 8, 10, 9, 10, 7, 10, 9])[(k % 10) + 1];
        insert into nps_responses (client_id, contact_id, score, comment, created_at, channel, professional_id, appointment_id, review_requested_at, review_clicked_at)
        values (c, ct, sc,
          (array['Amei o atendimento!', null, 'A Ana é maravilhosa', null, 'Voltarei com certeza', null, null, 'Demorou um pouco para começar', null, null])[(k % 10) + 1],
          start_at + interval '4 hours', (select channel_kind from contact_identities where contact_id = ct limit 1), pros[p], ap,
          case when sc >= 9 then start_at + interval '4 hours 1 minute' end, case when sc >= 9 and k % 2 = 0 then start_at + interval '5 hours' end);
      end if;
    end loop;
  end loop;
  update nps_responses n set conversation_id = (select v.id from conversations v where v.contact_id = n.contact_id order by v.created_at limit 1) where n.client_id = c;
  -- Notas de quem foi atendido pela equipe (para o NPS por atendente e por setor).
  insert into nps_responses (client_id, contact_id, conversation_id, score, comment, channel, created_at)
  select c, v.contact_id, v.id, (array[10, 9, 8, 10, 7])[(row_number() over (order by v.created_at))::int % 5 + 1],
    case when (row_number() over (order by v.created_at)) % 2 = 0 then 'Atendimento rápido e atencioso' end,
    (select ch9.kind from channels ch9 where ch9.id = v.channel_id), v.closed_at + interval '2 hours'
  from conversations v where v.client_id = c and v.status = 'encerrada' and v.assignee is not null;
  -- Uma nota baixa recente, para aparecer em "Com quem falar hoje".
  insert into nps_responses (client_id, contact_id, score, comment, created_at, channel, professional_id)
  values (c, eligible[2], 5, 'Esperei 20 minutos para ser atendida.', now() - interval '1 day', (select channel_kind from contact_identities where contact_id = eligible[2] limit 1), bru);

  -- Radar: aniversários nos próximos dias, responsáveis e alguns itens na fila.
  update contacts set birthday = make_date(1990 + (row_number % 15)::int, extract(month from now() + make_interval(days => (row_number % 6)::int))::int, extract(day from now() + make_interval(days => (row_number % 6)::int))::int)
  from (select id as cid, row_number() over (order by created_at) as row_number from contacts where client_id = c) x
  where contacts.id = x.cid and x.row_number % 7 = 3;
  update contacts set assigned_to = 'Juliana (recepção)' where client_id = c and name in ('Carla Mendes', 'Fernanda Alves', 'Amanda Ribeiro');
  insert into crm_tasks (client_id, contact_id, kind, reason, message, created_by_name, created_at)
  select c, id, 'contato_equipe', 'Detratores para recuperar', 'Ligar para entender a espera no atendimento.', 'Juliana (recepção)', now() - interval '2 hours'
  from contacts where id = eligible[2];

  -- Campanhas: programa de indicação, indicadores (promotores), indicações e prêmios; artes e legendas.
  insert into referral_programs (client_id, name, reward_type, reward_value, friend_reward_type, friend_reward_offering_id, trigger, reward_valid_days, invite_message, terms, created_by_name)
  values (c, 'Indique e ganhe', 'desconto_pct', 15, 'servico', o_aval, 'compareceu', 90,
    'Oi, {primeiro_nome}! Que bom ter você com a gente 💜 Indique uma amiga para o {empresa}: ela ganha {presente_amigo} e você ganha {recompensa} quando ela for atendida. Seu link: {link_indicacao}',
    'Válido para quem ainda não é cliente. Não acumula com outras promoções.', 'Juliana (recepção)')
  returning id into prog;
  for rec in select distinct n2.contact_id, ct2.name from nps_responses n2 join contacts ct2 on ct2.id = n2.contact_id where n2.client_id = c and n2.score >= 9 limit 5 loop
    insert into referrers (client_id, program_id, contact_id, code, invited_at, created_by_name)
    values (c, prog, rec.contact_id, upper(left(translate(split_part(rec.name, ' ', 1), 'áéíóúâêôãõç', 'aeiouaeoaoc'), 5)) || '-STUDIO' || n, now() - interval '20 days', 'Juliana (recepção)')
    returning id into refr;
    ref_ids := ref_ids || refr;
    n := n + 1;
  end loop;
  n := 0;
  for rec in select ct3.id, ct3.name,
      exists (select 1 from appointments a where a.contact_id = ct3.id and a.status = 'compareceu') as came,
      exists (select 1 from appointments a where a.contact_id = ct3.id) as booked
    from contacts ct3 where ct3.client_id = c and ct3.source in ('indicacao', 'organico')
      and ct3.id not in (select contact_id from referrers where client_id = c) order by ct3.created_at limit 9 loop
    insert into referrals (client_id, program_id, referrer_id, referred_contact_id, status, source, scheduled_at, converted_at, created_at)
    values (c, prog, ref_ids[(n % array_length(ref_ids, 1)) + 1], rec.id,
      case when rec.came then 'compareceu' when rec.booked then 'agendou' else 'lead' end, case when n % 4 = 0 then 'manual' else 'link' end,
      case when rec.booked then now() - interval '10 days' end, case when rec.came then now() - interval '7 days' end, now() - make_interval(days => 15 + n))
    returning id into refr;
    update contacts set source = 'indicacao' where id = rec.id;
    insert into referral_rewards (client_id, referral_id, beneficiary, contact_id, description, expires_on, created_at)
    values (c, refr, 'indicado', rec.id, 'Avaliação de pele grátis', (now() + interval '80 days')::date, now() - make_interval(days => 15 + n));
    if rec.came then
      insert into referral_rewards (client_id, referral_id, beneficiary, contact_id, description, status, expires_on, redeemed_at, redeemed_by_name, created_at)
      values (c, refr, 'indicador', (select contact_id from referrers where id = ref_ids[(n % array_length(ref_ids, 1)) + 1]), '15% de desconto',
        case when n % 3 = 0 then 'resgatado' else 'liberado' end, (now() + interval '83 days')::date,
        case when n % 3 = 0 then now() - interval '2 days' end, case when n % 3 = 0 then 'Juliana (recepção)' end, now() - interval '7 days');
    end if;
    n := n + 1;
  end loop;

  insert into content_arts (client_id, title, prompt, placements, template, content, captions, hashtags, created_by_name, updated_by_name) values
    (c, 'Drenagem linfática em promoção', 'Promoção de drenagem linfática de R$ 150 por R$ 129 até o fim do mês. Chamada para agendar pelo WhatsApp.',
      '{instagram_feed,whatsapp_campanha}', 'destaque',
      '{"badge":"Promoção","headline":"Drenagem linfática","subheadline":"Só até o fim do mês","body":"","price":"R$ 129","oldPrice":"R$ 150","cta":"Agende pelo WhatsApp","footer":"","photo":null,"showLogo":true,"showContacts":true}',
      '{"instagram":"Drenagem linfática de R$ 150 por R$ 129 até o fim do mês ✨\n\n👉 Agende pelo WhatsApp\n📍 Rua das Flores, 123 · Vila Mariana\n\n#studioexemplo #drenagem","whatsapp":"Oi, {primeiro_nome}! A drenagem linfática está de R$ 150 por R$ 129 até o fim do mês.\n\nQuer que eu reserve um horário para você? É só responder aqui 😊"}',
      '{#studioexemplo,#drenagem}', 'Juliana (recepção)', 'Juliana (recepção)'),
    (c, 'Indique e ganhe', 'Indique uma amiga: quem indica ganha 15% de desconto e a amiga ganha uma avaliação de pele grátis.',
      '{instagram_stories,whatsapp_status}', 'gradiente',
      '{"badge":"Indique e ganhe","headline":"Indique uma amiga","subheadline":"Você ganha 15% e ela ganha uma avaliação grátis","body":"","price":"","oldPrice":"","cta":"Peça seu link","footer":"","photo":null,"showLogo":true,"showContacts":true}',
      '{"stories":"Indique uma amiga 👉 Peça seu link","status":"Indique uma amiga e ganhe 15% 👉 Peça seu link"}', '{#studioexemplo}', 'Juliana (recepção)', 'Juliana (recepção)');
  insert into content_copies (client_id, objective, channel, title, body, created_by_name) values
    (c, 'promocao', 'instagram', 'Drenagem linfática', E'Um cuidado especial para você ✨: Drenagem linfática de R$ 150 por R$ 129 até o fim do mês.\n\n👉 Agende pelo link da bio ou pelo WhatsApp\n📍 Rua das Flores, 123, São Paulo\n\n#studioexemplo #drenagemlinfatica', 'Juliana (recepção)'),
    (c, 'agenda', 'whatsapp', 'Horários da semana', E'Oi, {primeiro_nome}! Ainda temos horários livres esta semana para Limpeza de pele 📅.\n\nQuer que eu veja um horário para você? É só responder aqui 😊', 'Juliana (recepção)');

  -- Endereço de alguns contatos (perfil do contato).
  update contacts set cep = x.cep, street = x.street, street_number = x.num, neighborhood = x.bairro, city = 'São Paulo, SP'
  from (values ('Carla Mendes', '04101000', 'Rua Domingos de Morais', '1200', 'Vila Mariana'),
               ('Fernanda Alves', '04014000', 'Rua Machado Bittencourt', '45', 'Vila Clementino'),
               ('Amanda Ribeiro', '04116000', 'Rua Afonso Celso', '310', 'Vila Mariana')) as x(name, cep, street, num, bairro)
  where contacts.client_id = c and contacts.name = x.name;

  -- Criador de campanhas: uma campanha na fila (com a arte) e um rascunho.
  insert into campaigns (client_id, name, objective, message, art_id, audience, status, recipients, queued_at, created_by_name, created_at)
  values (c, 'Drenagem: quem sumiu', 'reativacao',
    E'Oi, {primeiro_nome}! Sentimos sua falta 💜 A drenagem linfática está de R$ 150 por R$ 129 até o fim do mês. Quer que eu reserve um horário?',
    (select id from content_arts where client_id = c and title = 'Drenagem linfática em promoção'), '{"type":"lista","list":"sumiram"}', 'na_fila', 0, now() - interval '3 hours', 'Juliana (recepção)', now() - interval '4 hours')
  returning id into refr;
  insert into crm_tasks (client_id, contact_id, kind, reason, message, campaign_id, created_by_name, created_at)
  select c, ct4.id, 'mensagem_ia', 'Campanha: Drenagem: quem sumiu',
    'Oi, ' || split_part(ct4.name, ' ', 1) || '! Sentimos sua falta 💜 A drenagem linfática está de R$ 150 por R$ 129 até o fim do mês. Quer que eu reserve um horário?',
    refr, 'Juliana (recepção)', now() - interval '3 hours'
  from contacts ct4 where ct4.client_id = c and ct4.opted_out_at is null order by ct4.created_at limit 6;
  update campaigns set recipients = (select count(*) from crm_tasks where campaign_id = refr) where id = refr;
  insert into campaigns (client_id, name, objective, message, created_by_name, created_at)
  values (c, 'Aniversariantes do mês', 'data', E'Feliz aniversário, {primeiro_nome}! 🎉 Preparamos um presente para você: 10% de desconto em qualquer serviço este mês.', 'Juliana (recepção)', now() - interval '1 day');

  -- Conversas da equipe: respostas rápidas, notas internas e motivo de encerramento.
  insert into quick_replies (client_id, shortcut, title, body, category, created_by_name) values
    (c, 'preco', 'Tabela de preços', E'Oi {primeiro_nome}! Nossos principais valores:\n• Limpeza de pele: R$ 180\n• Drenagem linfática: R$ 129 (promoção)\n• Massagem relaxante: R$ 160\nQuer que eu veja um horário?', 'Preços', 'Juliana (recepção)'),
    (c, 'endereco', 'Endereço', 'Estamos na Rua das Flores, 123, sala 4, Vila Mariana (perto do metrô Ana Rosa). Tem estacionamento conveniado na esquina 🚗', 'Informações', 'Juliana (recepção)'),
    (c, 'confirmar', 'Confirmar horário', 'Oi {primeiro_nome}, tudo bem? Passando para confirmar seu horário. Posso confirmar? 😊', 'Agenda', 'Juliana (recepção)'),
    (c, 'obrigado', 'Pós-atendimento', 'Obrigada pela visita, {primeiro_nome}! Qualquer dúvida é só chamar. Aqui é {atendente}, do {empresa} 💜', 'Pós-atendimento', 'Juliana (recepção)');
  update conversations cv9 set close_reason = (array['Agendou', 'Tirou dúvida', 'Agendou', 'Remarcou ou cancelou', 'Cliente parou de responder', 'Agendou'])[1 + abs(hashtext(cv9.id::text)) % 6],
    closed_by_name = coalesce((select m9.name from members m9 where m9.user_id = cv9.assignee and m9.client_id = c), 'Naya (IA)')
  where cv9.client_id = c and cv9.status = 'encerrada';
  insert into conversation_notes (client_id, conversation_id, user_id, author_name, body, created_at)
  select c, cv8.id, u_ju, 'Juliana (recepção)', 'Cliente prefere horários depois das 17h. Já avisei a Beatriz.', cv8.last_message_at - interval '5 minutes'
  from conversations cv8 where cv8.client_id = c and cv8.status = 'humano' order by cv8.last_message_at desc limit 2;

  -- Satisfação por ponto de contato: cada avaliação também dá nota à recepção, ao profissional, à limpeza...
  insert into nps_answers (client_id, response_id, touchpoint_id, label, score)
  select c, nr.id, tp.id, case when tp.asks_professional then pr.name else tp.name end,
    greatest(0, least(10, nr.score + (abs(hashtext(nr.id::text || tp.name)) % 3) - 1))
  from nps_responses nr join nps_touchpoints tp on tp.client_id = c and tp.active
  left join professionals pr on pr.id = nr.professional_id
  where nr.client_id = c and (not tp.asks_professional or pr.id is not null) and abs(hashtext(nr.id::text || tp.name)) % 4 <> 0;
  -- Agendamentos marcados pela equipe ficam no nome de quem marcou (principais números de cada atendente).
  update appointments ap9 set created_by_name = (array['Juliana (recepção)', 'Marcos (comercial)', 'Juliana (recepção)', 'Beatriz (esteticista)'])[1 + abs(hashtext(ap9.id::text)) % 4]
  where ap9.client_id = c and ap9.source = 'equipe';

  -- Quem respondeu (ordem das respostas): preços pelos dados, parte pelo Cérebro direto, o resto pela IA.
  update messages mm set reply_layer = case when mm.body ~ 'R\$' then 'dados' when abs(hashtext(mm.id::text)) % 10 < 5 then 'cerebro' else 'ia' end
  where mm.client_id = c and mm.author = 'ia';

  insert into departments (client_id, name) select c, x from jsonb_array_elements_text(keep_departments) x on conflict (client_id, name) do nothing;
  insert into invites (client_id, role_id, token, expires_at, used_at, label, max_uses, uses, active, created_by_name, created_at)
  select c, (select id from roles where client_id = c and name = x ->> 'role'), x ->> 'token', (x ->> 'expires_at')::timestamptz, (x ->> 'used_at')::timestamptz,
    x ->> 'label', (x ->> 'max_uses')::int, (x ->> 'uses')::int, (x ->> 'active')::boolean, x ->> 'created_by_name', (x ->> 'created_at')::timestamptz
  from jsonb_array_elements(keep_invites) x;

  insert into members (client_id, user_id, role_id, name, email)
  select c, (x ->> 'user_id')::uuid, (select id from roles where client_id = c and (case when (x ->> 'owner')::boolean then is_owner else name = x ->> 'role' end) limit 1), x ->> 'name', x ->> 'email'
  from jsonb_array_elements(keep_members) x
  on conflict (client_id, user_id) do nothing;

  -- Uso de IA (modo sistema, sem custo) nos últimos dias.
  insert into ai_usage (client_id, task, provider, model, input_tokens, output_tokens, cost_micros, ms, created_at)
  select c, 'chat', 'sistema', 'regras', 0, 0, 0, 40 + (g % 60), now() - make_interval(hours => g * 3) from generate_series(1, 80) g;
end $$;

select c.name, (select count(*) from contacts where client_id = c.id) as contatos, (select count(*) from conversations where client_id = c.id) as conversas,
  (select count(*) from messages where client_id = c.id) as mensagens, (select count(*) from appointments where client_id = c.id) as agendamentos,
  (select count(*) from sales where client_id = c.id) as vendas, (select count(*) from nps_responses where client_id = c.id) as nps
from clients c where slug = 'studio-exemplo';
