-- Lembrete de agendamento: 1 hora antes (era 2 horas). A confirmação 24h antes não muda.
-- Reescreve só o necessário nas funções que já existem (mesmo método de 20261125000001), sem copiar o corpo inteiro:
--  1) appointments_lembrete: a tarefa passa a vencer 1 hora antes do início (novos agendamentos e remarcações);
--  2) clients_lembrete_automation: o nome padrão da máquina das empresas novas passa a ser "Lembrete 1h antes".
-- Tarefas JÁ agendadas continuam com a antecedência antiga até serem remarcadas; ver o acerto proposto na PR (não aplicado aqui).
do $$
declare
  fn text;
  from_text text;
  to_text text;
  oid_ oid;
  old_def text;
  new_def text;
begin
  foreach fn in array array['appointments_lembrete', 'clients_lembrete_automation'] loop
    if fn = 'appointments_lembrete' then from_text := 'interval ''2 hours'''; to_text := 'interval ''1 hour''';
    else from_text := 'Lembrete 2h antes'; to_text := 'Lembrete 1h antes';
    end if;
    select p.oid into oid_ from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = fn;
    if oid_ is null then raise exception 'função % não encontrada', fn; end if;
    old_def := pg_get_functiondef(oid_);
    new_def := replace(old_def, from_text, to_text);
    if new_def = old_def then raise exception 'função %: trecho "%" não encontrado', fn, from_text; end if;
    execute new_def;
  end loop;
end $$;

-- Nome da máquina nas empresas que ainda usam o nome padrão (nome personalizado não é tocado).
update public.automations set name = 'Lembrete 1h antes' where kind = 'lembrete' and managed and name = 'Lembrete 2h antes';
