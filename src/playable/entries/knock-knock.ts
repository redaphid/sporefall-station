import type { Playable } from '../types'

export default {
  id: 'knock-knock',
  title: 'Knock knock',
  subtitle: 'A sealed hatch, no card, and three grenades',
  tests: 'A grenade you find is as good as the one on your belt: it blows open any hatch it goes off at, sealed, locked or overgrown. And it is heard. It used to go off without a sound, and the hatch never noticed.',
  lookFor: 'Throw one at the hatch. It opens, and everybody next door comes to see who knocked. Throw one short and the hatch stays shut: a charge goes AT the door.',
  section: 'new',
  tags: ['grenade', 'hatch', 'noise', 'husk'],
  start: { kind: 'fixture', fixture: 'knock-knock' },
  shot: { tick: 160, zoom: 2 },
  demo: { throwAt: [12], range: 0, route: [{ x: 5.5, y: 5.5 }] },
} satisfies Playable
