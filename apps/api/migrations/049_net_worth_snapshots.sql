-- 049_net_worth_snapshots: one row per person per day holding the net worth that person could see that day (their own view:
-- private accounts of other members are not in it). History builds from the day it is first recorded; earlier days are
-- never reconstructed or guessed. Additive only.
CREATE TABLE net_worth_snapshots (
  user_id          uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  household_id     uuid        NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  snapshot_date    date        NOT NULL,
  currency         char(3)     NOT NULL,
  net_minor        bigint      NOT NULL,
  assets_minor     bigint      NOT NULL,
  liabilities_minor bigint     NOT NULL,
  liquid_minor     bigint      NOT NULL,
  locked_minor     bigint      NOT NULL,
  not_counted      integer     NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, snapshot_date)
);
CREATE INDEX net_worth_snapshots_household ON net_worth_snapshots (household_id);
