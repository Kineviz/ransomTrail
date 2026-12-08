import type { Params } from './bigquery';

const LEDGER = 'bigquery-public-data.crypto_bitcoin';
const INPUTS = `\`${LEDGER}.inputs\``;
const OUTPUTS = `\`${LEDGER}.outputs\``;
const TRANSACTIONS = `\`${LEDGER}.transactions\``;

/**
 * The three Bitcoin addresses the WannaCry ransom note told victims to pay, as published in
 * government and security-industry advisories in May 2017.
 */
export const RANSOM_WALLETS = ['12t9YDPgwueZ9NyMgw519p7AA8isjr6SMw', '13AM4VW2dhxYgXeQepoHkHSQuy6NgaEb94', '115p7UMMngoj1pMvkpHijcRdfJNXj6LrLn'];

/** The outbreak began on 12 May 2017; the wallets were emptied on 3 August 2017. */
export const PAYMENT_WINDOW = { from: '2017-05-11', to: '2017-08-10' };
/** Two weeks from the cash-out, enough for the money to reach the services that took it in. */
export const TRAIL_WINDOW = { from: '2017-08-03', to: '2017-08-17' };
/** A transfer with more inputs or outputs than this pools or pays out many people's money: a service. */
export const SERVICE_WIDTH = 20;
export const MAX_HOPS = 8;

/**
 * Every payment into the three wallets, with the addresses that paid it and the size of the
 * paying transaction. Reads about 20 GiB: three months of outputs, inputs and transaction sizes.
 * The ledger views are partitioned by day, so the date filters keep the scan to these months.
 */
export const PAYMENTS_SQL = `
WITH pay AS (
  SELECT o.transaction_hash AS tx, o.block_timestamp AS ts, a AS wallet, CAST(o.value AS FLOAT64) / 1e8 AS btc
  FROM ${OUTPUTS} o, UNNEST(o.addresses) a
  WHERE o.block_timestamp >= TIMESTAMP(@from) AND o.block_timestamp < TIMESTAMP(@to) AND a IN UNNEST(@wallets)
),
shape AS (
  SELECT \`hash\` AS tx, input_count AS n_in, output_count AS n_out
  FROM ${TRANSACTIONS}
  WHERE block_timestamp_month BETWEEN DATE_TRUNC(DATE(@from), MONTH) AND DATE(@to) AND \`hash\` IN (SELECT tx FROM pay)
),
payer AS (
  SELECT i.transaction_hash AS tx, ARRAY_AGG(DISTINCT a IGNORE NULLS) AS payers
  FROM ${INPUTS} i, UNNEST(i.addresses) a
  WHERE i.block_timestamp >= TIMESTAMP(@from) AND i.block_timestamp < TIMESTAMP(@to) AND i.transaction_hash IN (SELECT tx FROM pay)
  GROUP BY tx
)
SELECT pay.tx, FORMAT_TIMESTAMP('%FT%TZ', pay.ts) AS ts, pay.wallet, pay.btc, shape.n_in, shape.n_out, payer.payers
FROM pay LEFT JOIN shape USING (tx) LEFT JOIN payer USING (tx)
ORDER BY ts`;

export const paymentsParams = (): Params => ({ ...PAYMENT_WINDOW, wallets: RANSOM_WALLETS });

/**
 * The money trail, as a BigQuery script. It copies two weeks of the ledger from the cash-out on
 * into temporary tables, starts from the transfers that spent the ransom wallets, and follows
 * each transfer's outputs to the transfers that spent them, hop by hop. It does not follow money
 * out of a service: a transfer with very many inputs or outputs mixes in other people's money.
 *
 * Rows come back in three kinds: 'tx' (a transfer on the trail), 'in' (an address paying into
 * one, summed) and 'out' (an output of one, with whether it was spent within the two weeks).
 * The loop reads the temporary tables again on every hop, so the script bills about 19 GiB.
 */
export const TRAIL_SQL = `
DECLARE i INT64 DEFAULT 0;
CREATE TEMP TABLE ins AS
  SELECT transaction_hash AS tx, spent_transaction_hash AS prev, spent_output_index AS prev_index,
    addresses[SAFE_OFFSET(0)] AS address, CAST(value AS FLOAT64) / 1e8 AS btc
  FROM ${INPUTS} WHERE block_timestamp >= TIMESTAMP(@from) AND block_timestamp < TIMESTAMP(@to);
CREATE TEMP TABLE outs AS
  SELECT transaction_hash AS tx, block_timestamp AS ts, \`index\` AS idx,
    addresses[SAFE_OFFSET(0)] AS address, CAST(value AS FLOAT64) / 1e8 AS btc
  FROM ${OUTPUTS} WHERE block_timestamp >= TIMESTAMP(@from) AND block_timestamp < TIMESTAMP(@to);
CREATE TEMP TABLE shape AS
  SELECT tx, MIN(ts) AS ts, COUNTIF(k = 'i') AS n_in, COUNTIF(k = 'o') AS n_out
  FROM (SELECT tx, CAST(NULL AS TIMESTAMP) AS ts, 'i' AS k FROM ins UNION ALL SELECT tx, ts, 'o' FROM outs)
  GROUP BY tx;
CREATE TEMP TABLE trail AS SELECT DISTINCT 0 AS hop, tx FROM ins WHERE address IN UNNEST(@wallets);
LOOP
  SET i = i + 1;
  IF i > @hops THEN LEAVE; END IF;
  INSERT trail
  SELECT DISTINCT i, n.tx FROM ins n
  JOIN trail t ON n.prev = t.tx AND t.hop = i - 1
  JOIN shape s ON s.tx = t.tx
  WHERE (t.hop = 0 OR (s.n_in <= @wide AND s.n_out <= @wide)) AND n.tx NOT IN (SELECT tx FROM trail);
END LOOP;
CREATE TEMP TABLE marked AS
  SELECT t.hop, t.tx, s.ts, s.n_in, s.n_out, (t.hop > 0 AND (s.n_in > @wide OR s.n_out > @wide)) AS service
  FROM trail t JOIN shape s USING (tx);
SELECT 'tx' AS kind, hop, tx, FORMAT_TIMESTAMP('%FT%TZ', ts) AS ts, n_in, n_out, service,
  CAST(NULL AS STRING) AS address, CAST(NULL AS FLOAT64) AS btc, CAST(NULL AS INT64) AS inputs, CAST(NULL AS BOOL) AS spent
FROM marked
UNION ALL
SELECT 'in', m.hop, m.tx, NULL, NULL, NULL, NULL, i.address, SUM(i.btc), COUNT(*), NULL
FROM ins i JOIN marked m USING (tx)
WHERE NOT m.service OR i.prev IN (SELECT tx FROM trail)
GROUP BY m.hop, m.tx, i.address
UNION ALL
SELECT 'out', m.hop, m.tx, NULL, NULL, NULL, NULL, o.address, o.btc, NULL, sp.prev IS NOT NULL
FROM outs o JOIN marked m USING (tx)
LEFT JOIN (SELECT DISTINCT prev, prev_index FROM ins) sp ON sp.prev = o.tx AND sp.prev_index = o.idx
WHERE NOT m.service`;

export const trailParams = (): Params => ({ ...TRAIL_WINDOW, wallets: RANSOM_WALLETS, hops: MAX_HOPS, wide: SERVICE_WIDTH });

/** Measured on a real run, since BigQuery prices a script at 0 bytes in a dry run. */
export const TRAIL_MEASURED_BYTES = 19 * 1024 ** 3;
