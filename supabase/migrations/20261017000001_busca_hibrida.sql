-- Etapa 5A: busca híbrida no Cérebro (palavras + significado).
-- Documentos viram vários trechos de ~1.000 caracteres (antes era um trecho só, cortado em 20 mil).
-- O vetor de cada trecho é gerado pelo servidor (modelo fixo para todo o sistema, 1.536 números); até lá a busca usa só palavras.

-- Posição do último pedaço "sub" dentro de "s" (0 se não houver).
create or replace function public.last_position(s text, sub text)
returns int language sql immutable as $$
  select case when position(reverse(sub) in reverse(s)) = 0 then 0
    else length(s) - position(reverse(sub) in reverse(s)) - length(sub) + 2 end;
$$;

-- Divide um texto em pedaços, cortando de preferência em parágrafo, depois em fim de frase, depois em espaço,
-- com um pouco de sobreposição para não perder o sentido na emenda.
create or replace function public.brain_split(body text, size int default 1000, overlap int default 150)
returns setof text language plpgsql immutable set search_path = public as $$
declare
  rest text := btrim(coalesce(body, ''), E' \n\r\t');
  piece text;
  cut int;
  n int := 0;
begin
  while length(rest) > 0 and n < 300 loop
    n := n + 1;
    if length(rest) <= size then
      return next rest;
      exit;
    end if;
    piece := left(rest, size);
    cut := public.last_position(piece, E'\n');
    if cut < size / 2 then cut := public.last_position(piece, '. ') + 1; end if;
    if cut < size / 2 then cut := public.last_position(piece, ' '); end if;
    if cut < size / 2 then cut := size; end if;
    return next btrim(left(rest, cut), E' \n\r\t');
    rest := btrim(substr(rest, greatest(cut - overlap, 1) + 1), E' \n\r\t');
  end loop;
end $$;

create or replace function public.brain_documents_track()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from brain_chunks where document_id = new.id;
  if new.active and new.status = 'pronto' and length(coalesce(new.content, '')) > 0 then
    insert into brain_chunks (client_id, document_id, content)
    select new.client_id, new.id, new.name || ': ' || part from public.brain_split(left(new.content, 200000)) as part where length(part) > 0;
  end if;
  return new;
end $$;
revoke execute on function public.brain_documents_track() from public, anon, authenticated;

-- Documentos já prontos: refaz os trechos no formato novo.
update public.brain_documents set content = content where active and status = 'pronto';

-- Busca híbrida: junta a ordem por palavras (português, qualquer palavra) e por significado (quando houver vetor),
-- pela fusão das posições (quanto mais alto nas duas, melhor). Respeita as regras de acesso de quem chama.
create or replace function public.brain_search(target uuid, q text, q_embedding extensions.vector(1536) default null, k int default 6)
returns table (chunk_id bigint, item_id uuid, document_id uuid, title text, content text, keyword_rank int, semantic_rank int, similarity float, score float)
language sql stable set search_path = public, extensions as $$
  with query as (
    select case when plainto_tsquery('portuguese', coalesce(q, ''))::text = '' then null
      else to_tsquery('portuguese', replace(plainto_tsquery('portuguese', q)::text, ' & ', ' | ')) end as tsq
  ),
  kw as (
    select c.id, row_number() over (order by ts_rank_cd(c.fts, query.tsq) desc, c.id) as r
    from brain_chunks c, query
    where c.client_id = target and query.tsq is not null and c.fts @@ query.tsq
    order by r limit 20
  ),
  sem as (
    select c.id, row_number() over (order by c.embedding <=> q_embedding, c.id) as r, 1 - (c.embedding <=> q_embedding) as sim
    from brain_chunks c
    where c.client_id = target and q_embedding is not null and c.embedding is not null
    order by r limit 20
  )
  select c.id, c.item_id, c.document_id,
    coalesce(i.question, i.key, d.name) as title, c.content,
    kw.r::int, sem.r::int, sem.sim,
    coalesce(1.0 / (60 + kw.r), 0) + coalesce(1.0 / (60 + sem.r), 0) as score
  from brain_chunks c
  left join kw on kw.id = c.id
  left join sem on sem.id = c.id
  left join brain_items i on i.id = c.item_id
  left join brain_documents d on d.id = c.document_id
  where c.client_id = target and (kw.id is not null or sem.id is not null)
  order by score desc, c.id
  limit greatest(1, least(k, 20));
$$;
revoke execute on function public.brain_search(uuid, text, extensions.vector, int) from public, anon;
grant execute on function public.brain_search(uuid, text, extensions.vector, int) to authenticated, service_role;
