DROP POLICY IF EXISTS "Read community audio" ON storage.objects;
CREATE POLICY "Read own community audio" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id = 'community-audio' AND owner_id = (select auth.uid()::text));