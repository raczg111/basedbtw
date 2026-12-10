CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
CREATE TABLE public.leaderboard_search_index (
 track_id uuid PRIMARY KEY REFERENCES public.published_tracks(id) ON DELETE CASCADE,
 content text NOT NULL,
 model text NOT NULL DEFAULT 'google/gemini-embedding-2' CHECK (model = 'google/gemini-embedding-2'),
 embedding extensions.vector(3072) NOT NULL
);
GRANT ALL ON public.leaderboard_search_index TO service_role;
REVOKE ALL ON public.leaderboard_search_index FROM anon, authenticated;
ALTER TABLE public.leaderboard_search_index ENABLE ROW LEVEL SECURITY;
CREATE INDEX published_tracks_title_search_idx ON public.published_tracks USING gin (lower(title) extensions.gin_trgm_ops);
CREATE INDEX published_tracks_artist_search_idx ON public.published_tracks USING gin (lower(artist) extensions.gin_trgm_ops);
CREATE FUNCTION public.search_song_leaderboard(search_text text, query_embedding extensions.vector DEFAULT NULL, page_offset integer DEFAULT 0)
RETURNS TABLE(id uuid,title text,artist text,kind text,storage_path text,created_at timestamptz,score bigint,upvotes bigint,downvotes bigint,my_vote smallint,is_owner boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
 WITH query AS (
 SELECT lower(trim(left(search_text,100))) AS q
 ), matches AS (
 SELECT t.*, greatest(extensions.word_similarity(q.q,lower(t.title)),extensions.word_similarity(q.q,lower(t.artist))) AS fuzzy,
 CASE WHEN lower(t.title)=q.q OR lower(t.artist)=q.q THEN 3.0
 WHEN strpos(lower(t.title),q.q)>0 OR strpos(lower(t.artist),q.q)>0 THEN 2.0 ELSE 0.0 END AS exact,
 CASE WHEN query_embedding IS NOT NULL AND e.embedding IS NOT NULL THEN 1-(e.embedding OPERATOR(extensions.<=>) query_embedding) ELSE 0 END AS semantic
 FROM public.published_tracks t CROSS JOIN query q
 LEFT JOIN public.leaderboard_search_index e ON e.track_id=t.id AND e.content=t.title || E'\n' || t.artist
 WHERE length(q.q)>0
 ), candidates AS (
 SELECT m.id, greatest(m.exact,m.fuzzy * 1.2,m.semantic * 0.85) AS relevance FROM matches m
 WHERE m.exact>0 OR m.fuzzy>=0.3 OR m.semantic>=0.7
 ), ranked AS (
 SELECT t.id,t.title,t.artist,t.kind,t.storage_path,t.created_at,
 coalesce(sum(v.value),0)::bigint AS score,
 count(*) FILTER (WHERE v.value=1) AS upvotes,count(*) FILTER (WHERE v.value=-1) AS downvotes,
 coalesce(max(v.value) FILTER (WHERE v.user_id=auth.uid()),0)::smallint AS my_vote,
 coalesce(t.owner_id=auth.uid(),false) AS is_owner,c.relevance
 FROM candidates c JOIN public.published_tracks t ON t.id=c.id LEFT JOIN public.track_votes v ON v.track_id=t.id
 GROUP BY t.id,c.relevance
 )
 SELECT r.id,r.title,r.artist,r.kind,r.storage_path,r.created_at,r.score,r.upvotes,r.downvotes,r.my_vote,r.is_owner
 FROM ranked r ORDER BY r.relevance DESC,r.score DESC,r.created_at DESC,r.id
 LIMIT 25 OFFSET greatest(0,least(page_offset,100000));
$fn$;
REVOKE ALL ON FUNCTION public.search_song_leaderboard(text,extensions.vector,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_song_leaderboard(text,extensions.vector,integer) TO anon,authenticated,service_role;