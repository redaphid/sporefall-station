const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** How long ago `then` was, for a line somebody reads in passing. Nothing at all when it
 * was only just now, or when the clock says it has yet to come. */
export const ago = (then: number, now = Date.now()): string => {
  const ms = now - then
  if (!(ms >= 2 * MIN)) return ''
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min ago`
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ago`
  const days = Math.floor(ms / DAY)
  return days === 1 ? 'yesterday' : `${days} days ago`
}
