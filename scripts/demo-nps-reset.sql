-- Desfaz scripts/demo-nps-seed.sql na empresa de exemplo: apaga só as linhas criadas pelo seed (ids/marcas
-- descritos no cabeçalho dele) e reativa os pontos de contato que o seed tinha desativado.
-- As avaliações NPS originais do demo-seed.sql (apagadas pelo seed) só voltam rodando scripts/demo-seed.sql.
-- Rodar: node scripts/sql.mjs --file scripts/demo-nps-reset.sql

do $$
declare c uuid;
begin
  select id into c from clients where slug = 'studio-exemplo' and demo;
  if c is null then
    raise exception 'Empresa de exemplo (studio-exemplo, demo = true) não encontrada — nada foi alterado.';
  end if;
  delete from automation_runs where client_id = c and reason = 'seed-nps-demo';
  delete from surveys where client_id = c and id in (md5('naya-seed-nps-survey-1')::uuid, md5('naya-seed-nps-survey-2')::uuid);
  delete from nps_responses where client_id = c
    and id in (select md5('naya-seed-nps-r-' || g)::uuid from generate_series(1, 20000) g);
  delete from nps_touchpoints where client_id = c
    and id in (select md5('naya-seed-nps-tp-' || g)::uuid from generate_series(1, 6) g);
  update nps_touchpoints set active = true where client_id = c;
end $$;
