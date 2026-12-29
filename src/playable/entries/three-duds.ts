import type { Playable } from '../types'

export default {
  id: 'three-duds',
  title: 'Three duds',
  subtitle: 'Pay, and the machine deals again',
  tests: 'What scrip is for. Your gun is full, none of the three cards on the wall does anything on it, and you have 200 scrip in your pocket. The button under the cards buys three others.',
  lookFor: 'The first new deal costs 60, the next one 120: with 200 you can pay for both. The three you gave back do not come back at once. When you cannot pay, the button is grey. A press you were still holding buys nothing and takes nothing.',
  section: 'new',
  tags: ['cards', 'scrip', 'Rivet Driver'],
  start: { kind: 'fixture', fixture: 'three-duds' },
  // The picture is the hand itself: capture.mjs hides it, so this one was taken with it up.
  shot: { tick: 40, zoom: 1.4 },
  demo: { range: 0, fireFrom: 1000 },
} satisfies Playable
