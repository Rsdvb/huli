// Huli: how the usage queries read a guest's sessions alone, from the rows instead of the buckets.

import { QUARTER_MS } from './model'

const known = (amount: string): string => `CASE WHEN usage_unknown = 1 THEN 0 ELSE ${amount} END`

/** What a row adds to its bucket: a request whose usage is unknown is counted apart, alone. */
export const ROW_AMOUNTS = `
    ${known('1')} AS rows, usage_unknown AS unknown_requests,
    ${known('turn')} AS turns, ${known('model_turn')} AS model_turns,
    ${known('input')} AS input, ${known('output')} AS output,
    ${known('COALESCE(reasoning, 0)')} AS reasoning, ${known('cache_read')} AS cache_read,
    ${known('cache_write')} AS cache_write, ${known('cache_write_1h')} AS cache_write_1h,
    ${known('images')} AS images, ${known('image_bytes')} AS image_bytes,
    ${known('cost IS NOT NULL')} AS reported, ${known('COALESCE(cost, 0)')} AS cost`

/**
 * The rows of the sessions a JSON list of `usageSessionKey`s names, each as a bucket of its
 * own, so the queries over the buckets read them as they read the buckets.
 */
export const SESSION_ROWS = `(
  SELECT CAST(at / ${QUARTER_MS} AS INTEGER) AS quarter, source, agent_id, session_id, model,
    COALESCE(project, '') AS project, at, ${ROW_AMOUNTS}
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
