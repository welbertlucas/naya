-- Rollback do M3: remove as quatro policies restritivas de leitura e a função de apoio. Nada mais foi alterado pela migration.
drop policy "agenda: leitura por permissão e módulo" on public.appointments;
drop policy "agenda: leitura por permissão e módulo" on public.appointment_history;
drop policy "agenda: leitura por permissão e módulo" on public.booking_holds;
drop policy "agenda: leitura por permissão e módulo" on public.pending_actions;
drop function private.agenda_leitura_clients();
