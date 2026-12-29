import type { Playable } from '../types'

export default {
  id: 'boss-crouch',
  title: 'It crouches first',
  subtitle: 'The Mireclaw Alpha, one hold, and you',
  tests: 'The boss winds up before it strikes: 22 ticks of crouch with the way it will go marked on the floor, one heavy blow for everybody on that way, its own brood too, then 32 ticks spent.',
  lookFor: 'Stand in the marks and it hits you once, hard. Step out of them, or roll as it springs, and it hits the floor: that is when to shoot. A grenade while it crouches knocks it over.',
  section: 'new',
  tags: ['boss', 'wind-up', 'dodge'],
  start: { kind: 'fixture', fixture: 'boss-crouch' },
  shot: { tick: 66, zoom: 1.8 },
  demo: { route: [{ x: 11.5, y: 9.5 }], range: 0 },
} satisfies Playable
