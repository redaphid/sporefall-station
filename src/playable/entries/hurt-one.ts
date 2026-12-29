import type { Playable } from '../types'

export default {
  id: 'hurt-one',
  title: 'Hurt one, hurt both',
  subtitle: 'Your rounds tie two together',
  tests: 'The Tether card. The first one you hit is marked, the next one you hit is tied to it for four seconds, and half of what either loses the other loses too, armour or no armour.',
  lookFor: 'A violet loop round the feet of the marked one, then a line between two. Tie a brute to something soft and shoot the soft one: the brute feels it past his plate. Let one fall and the other is marked again. More than six tiles apart, the line snaps. Against one alone the card does nothing.',
  section: 'builds',
  tags: ['Tether', 'cards', 'Rivet Driver'],
  start: { kind: 'fixture', fixture: 'hurt-one' },
  shot: { tick: 214, zoom: 1.8 },
  demo: { range: 6 },
} satisfies Playable
