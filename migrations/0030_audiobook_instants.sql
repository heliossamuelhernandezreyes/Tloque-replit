-- Drizzle wrote lease/start/finish using UTC ISO strings. created_at defaulted
-- to database local time. Keep existing deadlines when changing column types.
DO $$
DECLARE
  col text;
  source_zone text;
BEGIN
  FOREACH col IN ARRAY ARRAY['lease_expires_at','started_at','finished_at','created_at']
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'audiobook_jobs'
         AND column_name = col AND data_type = 'timestamp without time zone') THEN
      source_zone := CASE WHEN col = 'created_at' THEN current_setting('TimeZone') ELSE 'UTC' END;
      EXECUTE format('ALTER TABLE audiobook_jobs ALTER COLUMN %I TYPE timestamptz USING %I AT TIME ZONE %L', col, col, source_zone);
    END IF;
  END LOOP;
END $$;
