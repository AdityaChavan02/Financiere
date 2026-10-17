-- Multiply the demo household's transactions to about 50k by copying them back in time (new ids, shifted dates).
-- Throw-away database only.
DO $$
DECLARE
  cols text;
  sel text;
  k int;
  before_n bigint;
BEGIN
  SELECT count(*) INTO before_n FROM transactions;
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position),
         string_agg(CASE column_name
                      WHEN 'id' THEN 'gen_random_uuid()'
                      WHEN 'posted_on' THEN '(posted_on - make_interval(days => (random() * 2100)::int + 1))'
                      WHEN 'import_hash' THEN 'NULL'
                      WHEN 'external_id' THEN 'NULL'
                      ELSE quote_ident(column_name) END, ', ' ORDER BY ordinal_position)
    INTO cols, sel
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'transactions'
     AND is_generated = 'NEVER'
     AND column_name NOT IN ('search', 'tsv');
  FOR k IN 1..90 LOOP
    EXECUTE format(
      'INSERT INTO transactions (%s) SELECT %s FROM transactions WHERE posted_on > current_date - 420 AND NOT is_split AND id IN (SELECT id FROM transactions WHERE posted_on > current_date - 420 ORDER BY random() LIMIT 700)',
      cols, replace(sel, '$1', k::text));
  END LOOP;
  RAISE NOTICE 'transactions: % -> %', before_n, (SELECT count(*) FROM transactions);
END $$;
ANALYZE;
