CREATE TABLE public.published_tracks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL DEFAULT auth.uid(),
 title text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 100),
 artist text NOT NULL CHECK (char_length(trim(artist)) BETWEEN 1 AND 40),
 kind text NOT NULL CHECK (kind IN ('song','edit','recording')),
 storage_path text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, DELETE ON public.published_tracks TO authenticated;
GRANT SELECT ON public.published_tracks TO anon;
GRANT ALL ON public.published_tracks TO service_role;
ALTER TABLE public.published_tracks ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public tracks can be read" ON public.published_tracks FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Publish own audio" ON public.published_tracks FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid() AND split_part(storage_path,'/',1) = auth.uid()::text AND EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'community-audio' AND name = storage_path AND owner_id = auth.uid()::text));
CREATE POLICY "Remove own tracks" ON public.published_tracks FOR DELETE TO authenticated USING (owner_id = auth.uid());
CREATE INDEX published_tracks_owner_idx ON public.published_tracks(owner_id);
CREATE TABLE public.track_votes (
 track_id uuid NOT NULL REFERENCES public.published_tracks(id) ON DELETE CASCADE,
 user_id uuid NOT NULL DEFAULT auth.uid(),
 value smallint NOT NULL CHECK (value IN (-1,1)),
 PRIMARY KEY(track_id,user_id)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.track_votes TO authenticated;
GRANT ALL ON public.track_votes TO service_role;
ALTER TABLE public.track_votes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Read own vote" ON public.track_votes FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Cast own vote" ON public.track_votes FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "Change own vote" ON public.track_votes FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
CREATE POLICY "Remove own vote" ON public.track_votes FOR DELETE TO authenticated USING (user_id = auth.uid());
CREATE INDEX track_votes_user_idx ON public.track_votes(user_id);
CREATE OR REPLACE FUNCTION public.song_leaderboard(page_offset integer DEFAULT 0)
RETURNS TABLE (id uuid, title text, artist text, kind text, storage_path text, created_at timestamptz, score bigint, upvotes bigint, downvotes bigint, my_vote smallint, is_owner boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT t.id,t.title,t.artist,t.kind,t.storage_path,t.created_at,
 coalesce(sum(v.value),0)::bigint,
 count(*) FILTER (WHERE v.value=1),count(*) FILTER (WHERE v.value=-1),
 coalesce(max(v.value) FILTER (WHERE v.user_id = auth.uid()),0)::smallint,
 coalesce(t.owner_id=auth.uid(),false)
 FROM public.published_tracks t LEFT JOIN public.track_votes v ON v.track_id=t.id
 GROUP BY t.id ORDER BY coalesce(sum(v.value),0) DESC,t.created_at DESC,t.id
 LIMIT 25 OFFSET greatest(0,least(page_offset,100000));
$$;
REVOKE ALL ON FUNCTION public.song_leaderboard(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.song_leaderboard(integer) TO anon,authenticated,service_role;
CREATE POLICY "Upload own community audio" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id='community-audio' AND (storage.foldername(name))[1]=auth.uid()::text);
CREATE POLICY "Read community audio" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id='community-audio');
CREATE POLICY "Remove own community audio" ON storage.objects FOR DELETE TO authenticated USING (bucket_id='community-audio' AND owner_id=auth.uid()::text);