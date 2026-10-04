-- Domínio próprio (2026-10-04): o sistema passou a responder em https://app.naya.ia.br. Os jobs do pg_cron foram
-- agendados com o endereço provisório da Vercel (naya-liard.vercel.app), que continua valendo como alias, mas o
-- endereço oficial agora é o do domínio. Troca só a URL dentro do comando de cada job; agenda, segredo (Vault) e
-- corpo continuam iguais. Idempotente: rodar de novo não acha mais nada para trocar.
do $$
declare
  j record;
begin
  for j in select jobid, jobname, command from cron.job where command like '%https://naya-liard.vercel.app/%' loop
    perform cron.alter_job(j.jobid, command := replace(j.command, 'https://naya-liard.vercel.app/', 'https://app.naya.ia.br/'));
    raise notice 'job % agora chama app.naya.ia.br', j.jobname;
  end loop;
exception when others then
  raise notice 'não foi possível atualizar os jobs do pg_cron: %', sqlerrm;
end $$;
