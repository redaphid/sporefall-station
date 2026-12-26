import type { Playable } from '../types'

export default {
  id: 'side-doors',
  title: 'Side doors',
  subtitle: 'Three doorways in a line, side on, and one key held',
  tests: 'Boots drawn where the body is. Line your boots up with the middle of a doorway and walk straight in: the wall you would have clipped is no longer in the way. Your shots leave from the gun and go through the middle of the door too.',
  lookFor: 'Hold right and do not touch up or down. You go through all three doorways without a catch. Turn round in the last room: the spore mites come back down the line and your shots go through every doorway between you.',
  section: 'new',
  tags: ['doorways', 'movement', 'Rivet Driver', 'sporeling'],
  start: { kind: 'fixture', fixture: 'side-doors' },
  shot: { tick: 91, zoom: 1.6 },
  demo: { route: [{ x: 25.5, y: 4.25 }], range: 20, fireFrom: 88 },
} satisfies Playable
