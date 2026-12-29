import { expect, it } from 'vitest'
import { ago } from './ago'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

it.each([
  [0, ''],
  [2 * MIN - 1, ''],
  [2 * MIN, '2 min ago'],
  [HOUR - 1, '59 min ago'],
  [HOUR, '1 h ago'],
  [DAY - 1, '23 h ago'],
  [DAY, 'yesterday'],
  [2 * DAY - 1, 'yesterday'],
  [2 * DAY, '2 days ago'],
  [400 * DAY, '400 days ago'],
  // Somebody has put the clock back, or the save has no time on it at all.
  [-HOUR, ''],
  [Number.NaN, ''],
])('%i ms ago is said as "%s"', (ms, words) => expect(ago(5_000, 5_000 + ms)).toBe(words))
