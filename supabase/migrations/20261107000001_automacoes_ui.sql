-- Suporte à tela /automacoes: a única peça de banco que faltava é travar "falta_deteccao sempre ativa" na
-- última camada, como pedido — a tela e a action já bloqueiam isso sozinhas (defesa em profundidade), mas uma
-- regra tão importante quanto "a detecção de falta nunca para" merece estar garantida pelo próprio schema,
-- não só pelo código.
--
-- Uma CHECK constraint, não um trigger: diferente de um trigger (que pode, em teoria, ser contornado por quem
-- tiver privilégio para desabilitá-lo), uma CHECK constraint é imposta pelo próprio Postgres em toda escrita,
-- de qualquer papel, inclusive service_role — é a camada mais forte disponível para esta regra específica.
-- Só restringe kind='falta_deteccao'; não toca em active de nenhuma outra automação (managed ou não).
alter table public.automations add constraint automations_falta_deteccao_sempre_ativa check (kind <> 'falta_deteccao' or active);
