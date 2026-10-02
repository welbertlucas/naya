-- Limpeza diária das fotos do criador de artes que nenhuma arte nem modelo usa há mais de 60 dias.
-- A rota confere as referências duas vezes antes de apagar (src/lib/art-photos.ts). 06:30 UTC = 03:30 em Brasília.
-- Mesmo CRON_SECRET (Vault: automations_cron_secret) dos outros agendamentos — nenhum segredo novo.
do $$
begin
  perform cron.schedule(
    'limpeza-fotos-artes',
    '30 6 * * *',
    $job$select net.http_post(
      url := 'https://naya-liard.vercel.app/api/cron/limpeza-fotos',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'automations_cron_secret'), ''),
        'Content-Type', 'application/json'
      ),
      body := '{}'::jsonb
    );$job$
  );
exception when others then
  raise notice 'não foi possível agendar limpeza-fotos-artes (pg_cron indisponível): %', sqlerrm;
end $$;
