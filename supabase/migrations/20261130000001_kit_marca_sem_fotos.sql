-- "Fotos da marca" saiu do Kit da marca (as fotos das artes têm o bucket "artes"): a coluna ficou sem uso e sem nenhum código
-- que a leia. Nenhuma empresa tem foto guardada nela (conferido: todas vazias antes de remover).
alter table public.brand_kits drop column if exists photos;
