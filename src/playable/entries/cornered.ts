import type { Playable } from '../types'

export default {
  id: 'cornered',
  title: 'Cornered',
  subtitle: 'Three hurt spore mites, and one gap in the wall',
  tests: 'How a frightened creature runs: straight from you, along a wall when one is in the way, and into a corner when there is nowhere else. Cornered, it stands still and watches you until you move.',
  lookFor: 'Walk them into a corner and stop: they hold still and stare. Then come round the far side: they bolt along the wall, and some slip out at the gap at the top.',
  section: 'new',
  tags: ['fleeing', 'sporeling'],
  start: { kind: 'fixture', fixture: 'cornered' },
  shot: { tick: 145, zoom: 1.6 },
  demo: { route: [{ x: 12, y: 11 }, { x: 15.5, y: 8 }, { x: 14.5, y: 13.5 }, { x: 18.65, y: 12.5 }, { x: 18.65, y: 8 }, { x: 14, y: 6.5 }, { x: 9, y: 6 }], range: 0, dwell: 45 },
} satisfies Playable
