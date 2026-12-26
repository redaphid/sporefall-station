import type { Playable } from '../types'

export default {
  id: 'burning-low',
  title: 'Wait for it',
  subtitle: 'The only way through is on fire. For now',
  tests: 'What a fire tells you. The floor is alight to the edge of each burning tile, and no further: that is where it hurts. How high the flames are says how long they have left. And whoever comes through it can be seen, from the head to the shins.',
  lookFor: 'Three of them would rather burn than wait. Shoot them while they stand in it. Then watch the flames: in the last three seconds they sink, and a second before the end half of them are out. It burns until the floor is dark again: step in a second early and you lose your whole bar. Wait, and walk through for nothing.',
  section: 'new',
  tags: ['fire', 'brute', 'sporeling'],
  start: { kind: 'fixture', fixture: 'burning-low' },
  shot: { tick: 84, zoom: 1.7 },
  demo: { route: [{ x: 3.5, y: 4.5 }, { x: 13, y: 4.5 }], dwell: 262 },
} satisfies Playable
