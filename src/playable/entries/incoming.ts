import type { Playable } from '../types'

export default {
  id: 'incoming',
  title: 'Something in the air',
  subtitle: 'Two siege guns, and a wall that will not help you',
  tests: 'Siege shells: a mark on the floor shows where each one comes down, how wide it hurts and how long you have.',
  lookFor: 'A ring opens where a shell will land, and its arrows close as it falls. Step out before they meet. One gun is behind the wall: the other tells it where you are.',
  section: 'new',
  tags: ['siege gun', 'shells', 'Rivet Driver'],
  start: { kind: 'fixture', fixture: 'incoming' },
  shot: { tick: 67, zoom: 2 },
} satisfies Playable
