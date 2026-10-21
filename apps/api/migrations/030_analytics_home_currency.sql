-- Every total of money in and out (home screen, budgets, reports, insights, plan, goals) reads analytics_lines.
-- Until now its amounts were in each account's own currency and were added together as they were, so a
-- dollar account's cents were counted as rupee paise. From here on the view converts every line into the
-- household's currency at the rate of the day it was posted (or the latest earlier rate within the
-- household's look-back), exactly as the net-worth figure does; a line with no rate is left out, never guessed.
-- analytics_lines_all keeps every line with its original amount for screens that need to say what was left out.

-- Minor-unit digits, the same table as packages/core/src/money.ts (default 2).
CREATE FUNCTION currency_exponent(cur text) RETURNS int
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE upper(trim(cur))
    WHEN 'JPY' THEN 0 WHEN 'KRW' THEN 0 WHEN 'VND' THEN 0 WHEN 'CLP' THEN 0 WHEN 'ISK' THEN 0 WHEN 'UGX' THEN 0
    WHEN 'KWD' THEN 3 WHEN 'BHD' THEN 3 WHEN 'OMR' THEN 3 WHEN 'JOD' THEN 3 WHEN 'TND' THEN 3
    ELSE 2 END
$$;

-- Units of `to_cur` per one unit of `from_cur` on `on_date`: the latest rate on or before the day within the
-- look-back, a direct quote beating an inverted one on the same day (as pickRate in packages/core/src/fx.ts).
CREATE FUNCTION fx_rate_on(hh uuid, from_cur text, to_cur text, on_date date, lookback int) RETURNS numeric
LANGUAGE sql STABLE AS $$
  SELECT r FROM (
    SELECT rate AS r, rate_date, 0 AS inverted FROM exchange_rates
     WHERE household_id = hh AND from_currency = from_cur AND to_currency = to_cur
       AND rate_date <= on_date AND rate_date >= on_date - lookback
    UNION ALL
    SELECT round(1 / rate, 10), rate_date, 1 FROM exchange_rates
     WHERE household_id = hh AND from_currency = to_cur AND to_currency = from_cur
       AND rate_date <= on_date AND rate_date >= on_date - lookback
  ) q ORDER BY rate_date DESC, inverted LIMIT 1
$$;

-- An amount in the household's currency, rounded half away from zero to its minor unit; NULL with no rate.
CREATE FUNCTION to_home_minor(hh uuid, amount numeric, from_cur text, to_cur text, on_date date, lookback int)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN trim(from_cur) = trim(to_cur) THEN amount::bigint
    ELSE round(amount * fx_rate_on(hh, trim(from_cur), trim(to_cur), on_date, lookback)
               * power(10::numeric, currency_exponent(to_cur) - currency_exponent(from_cur)))::bigint
  END
$$;

DROP VIEW analytics_lines;

CREATE VIEW analytics_lines_all AS
  SELECT l.transaction_id, l.household_id, l.account_id, l.posted_on, l.category_id, l.merchant_id,
         trim(a.currency) AS currency, l.amount_minor::bigint AS original_minor,
         CASE WHEN trim(a.currency) = trim(h.currency) THEN l.amount_minor::bigint
              ELSE to_home_minor(l.household_id, l.amount_minor, a.currency::text, h.currency::text, l.posted_on,
                     COALESCE((hs.settings->>'fxLookbackDays')::int, 30))
         END AS home_minor
    FROM (
      SELECT x.transaction_id, x.household_id, x.account_id, x.posted_on, x.amount_minor, x.category_id, x.merchant_id
        FROM (
          SELECT t.id AS transaction_id, t.household_id, t.account_id, t.posted_on,
                 CASE
                   WHEN COALESCE(hs.settings->>'refundAttribution', 'original') <> 'original' THEN t.amount_minor
                   WHEN t.amount_minor < 0 THEN LEAST(0, t.amount_minor + COALESCE(offs.minor, 0))
                   WHEN t.amount_minor > 0 THEN GREATEST(0, t.amount_minor - COALESCE(used.minor, 0))
                   ELSE 0
                 END AS amount_minor,
                 t.category_id, t.merchant_id
            FROM transactions t
            LEFT JOIN household_settings hs ON hs.household_id = t.household_id
            LEFT JOIN (SELECT original_tx_id AS tx, sum(amount_minor) AS minor FROM refund_links
                        WHERE state = 'confirmed' GROUP BY original_tx_id) offs ON offs.tx = t.id
            LEFT JOIN (SELECT refund_tx_id AS tx, sum(amount_minor) AS minor FROM refund_links
                        WHERE state = 'confirmed' GROUP BY refund_tx_id) used ON used.tx = t.id
           WHERE t.in_analytics AND NOT t.is_split
        ) x
       WHERE x.amount_minor <> 0
      UNION ALL
      SELECT s.transaction_id, t.household_id, t.account_id, t.posted_on, s.amount_minor, s.category_id, t.merchant_id
        FROM transaction_splits s
        JOIN transactions t ON t.id = s.transaction_id
       WHERE t.in_analytics AND t.is_split
    ) l
    JOIN accounts a ON a.id = l.account_id
    JOIN households h ON h.id = l.household_id
    LEFT JOIN household_settings hs ON hs.household_id = l.household_id;

CREATE VIEW analytics_lines AS
  SELECT transaction_id, household_id, account_id, posted_on, home_minor AS amount_minor, category_id, merchant_id
    FROM analytics_lines_all
   WHERE home_minor IS NOT NULL;
