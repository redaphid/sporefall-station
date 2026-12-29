import type { Playable } from '../types'

export default {
  id: 'the-echo',
  title: 'The Echo',
  subtitle: 'A boss that learns what hits it',
  tests: 'The second boss. Whatever you hurt it with does less and less, and the line under its bar says so. It strikes as the Alpha does: a crouch, the way it will go marked on the floor, one heavy blow. Spent after that, it forgets everything.',
  lookFor: 'Hold the trigger from far off and your gun goes dull. Let it come, step out of the marks, and shoot while it is spent: full damage. A grenade while it crouches knocks it over, and that counts. Fire is learned apart from bullets. It still wears the Alpha’s body: its own is not painted yet.',
  section: 'new',
  tags: ['boss', 'Echo', 'wind-up'],
  start: { kind: 'fixture', fixture: 'the-echo' },
  shot: { tick: 150, zoom: 1.6 },
  demo: { route: [{ x: 8.5, y: 9.5 }] },
} satisfies Playable
