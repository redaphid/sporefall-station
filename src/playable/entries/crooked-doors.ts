import type { Playable } from '../types'

export default {
  id: 'crooked-doors',
  title: 'Crooked doors',
  subtitle: 'Three doorways, none in line, and a brood behind you',
  tests: 'What a door frame does to somebody in a hurry. Clip the corner of one and you roll round it and keep going, and so does whatever is after you. A flat wall still stops you.',
  lookFor: 'Hold the stick at the next doorway and do not let go. You slip past every frame without stopping. Then wait inside a room: the spore mites come round the frame too, instead of hanging on it.',
  section: 'new',
  tags: ['doorways', 'movement', 'sporeling'],
  start: { kind: 'fixture', fixture: 'crooked-doors' },
  shot: { tick: 48, zoom: 1.6 },
  demo: { route: [{ x: 10.3, y: 2 }, { x: 15.7, y: 8.9 }, { x: 21.6, y: 2.9 }], range: 0 },
} satisfies Playable
