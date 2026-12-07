-- Conector EVO: a leitura diária passa a começar às 4h (antes 7h). O suporte do EVO indica a janela de 0h a 5h para consultas,
-- e às 4h a carga noturna do Atlas (que começa 0h37) já terminou. Vale para os conectores ligados daqui em diante; os que já
-- existem mantêm o horário gravado (o do piloto foi mudado à mão para 4h em 07/12/2026).
alter table public.evo_connectors alter column run_hour set default 4;
