import type { Playable } from '../types'

export default {
  id: 'spore-hatch',
  title: 'That is not a fire',
  subtitle: 'An overgrown hatch, and a grenade to open it',
  tests: 'What comes out of a hatch the bog has grown over. It is a cloud of spores, and it is drawn as one: low, round and rolling, where a fire is upright and pointed. A fire costs you more than your whole bar to run through. This costs you a cough and about an eighth of it.',
  lookFor: 'Blast the hatch with your Grenade special and watch the doorway fill. Then walk through: you are in it to the knee, and you can still see everybody else. Wait instead, and it thins out by itself.',
  section: 'new',
  tags: ['spores', 'hatch', 'sporeling'],
  start: { kind: 'fixture', fixture: 'spore-hatch' },
  shot: { tick: 66, zoom: 1.7 },
  demo: { specialAt: [10], range: 0, route: [{ x: 6.8, y: 5.5 }] },
} satisfies Playable
