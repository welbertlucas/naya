-- Rollback da fatia 2 do Pacote B: remove a tabela de modalidades da empresa (e, com ela, as policies, índices e restrições). Apaga as modalidades cadastradas e os textos
-- editados: antes de aplicar em produção, exportar o que importar. Nada mais foi alterado pela migration. Depois do rollback a Naya volta a responder como antes.
drop table public.company_modalities;
