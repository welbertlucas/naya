-- Chat da equipe: além de quem mandou, quem tem a permissão "equipe" (dono/gerente) também pode apagar
-- qualquer mensagem, para moderação — mesma permissão que já vale para criar/apagar grupos.
drop policy "apagar a sua" on public.team_messages;
create policy "apagar" on public.team_messages for delete using (user_id = auth.uid() or public.has_perm(client_id, 'equipe'));
