// A copy of a plain thing, the very one that JSON.parse(JSON.stringify(v)) gives, in a
// third of the time. The whole world is copied in one tick, once a second for the reel
// and again for the kept run; on a slow phone that was a picture lost.

/** Plain data only, as all of the world is: no dates, maps or classes. What JSON leaves
 * out is left out (undefined, functions), and what it cannot say becomes null (NaN). */
export const plainCopy = <T>(v: T): T => {
  try {
    return copyOf(v) as T
  } catch (err) {
    if (!(err instanceof RangeError)) throw err
    throw new TypeError('circular: a thing that holds itself cannot be copied', { cause: err })
  }
}

const copyOf = (v: unknown): unknown => {
  switch (typeof v) {
    case 'number':
      return Number.isFinite(v) ? v + 0 : null // + 0: there is no -0 in JSON
    case 'string':
    case 'boolean':
      return v
    case 'object':
      break
    case 'bigint':
      throw new TypeError('a bigint cannot be kept')
    default:
      return undefined
  }
  if (v === null) return null
  if (Array.isArray(v)) {
    const list: unknown[] = []
    for (let i = 0; i < v.length; i++) list.push(copyOf(v[i]) ?? null)
    return list
  }
  const from = v as Record<string, unknown>
  const to: Record<string, unknown> = {}
  for (const k of Object.keys(from)) {
    const x = copyOf(from[k])
    // A link is made by anybody: no key of it may stand in for where a thing comes from.
    if (x !== undefined && k !== '__proto__') to[k] = x
  }
  return to
}
