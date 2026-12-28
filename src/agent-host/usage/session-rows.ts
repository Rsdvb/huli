// Huli: how the usage queries read a guest's sessions alone, from the rows instead of the buckets.

import { QUARTER_MS } from './model'

/**
 * The rows of the sessions a JSON list of `usageSessionKey`s names, each as a bucket of its
 * own, so the queries over the buckets read them as they read the buckets.
 */
export const SESSION_ROWS = `(
  SELECT CAST(at / ${QUARTER_MS} AS INTEGER) AS quarter, source, agent_id, session_id, model,
    COALESCE(project, '') AS project, at, cost IS NOT NULL AS reported, 1 AS rows, turn AS turns, model_turn AS model_turns,
    input, output, COALESCE(reasoning, 0) AS reasoning, cache_read, cache_write, cache_write_1h,
    images, image_bytes, COALESCE(cost, 0) AS cost
  FROM usage
  WHERE session_id IS NOT NULL AND session_id != ''
    AND agent_id || char(10) || session_id IN (SELECT value FROM json_each(?))
) AS b`

/**
 * The buckets' range and filters for `SESSION_ROWS`. A row's time says which quarter hours it is in
 * and has an index; by the quarter worked out from it, every read went through the whole record.
 */
export const sessionWhere = (bucketsWhere: string): string =>
  bucketsWhere.replace(/b\.quarter (>=|<) \?/g, `b.at $1 ? * ${QUARTER_MS}`)
