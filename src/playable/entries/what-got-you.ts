import type { Playable } from '../types'

export default {
  id: 'what-got-you',
  title: 'What got you',
  subtitle: 'A small room, three of them, and nowhere to be',
  tests: 'The screen you get when you go down or die names what took your last full bar of health: a face, a name, a bar and the hp for each, worst first, and who landed the last blow.',
  lookFor: 'Stand still and lose. It takes about eight seconds. The brute should top the list, with the spore mite and the cinder husk under it. Then get up, or run it back, and go down some other way: your own grenade counts too.',
  section: 'new',
  tags: ['run over', 'brute', 'sporeling', 'cinder'],
  start: { kind: 'fixture', fixture: 'what-got-you' },
  shot: { tick: 134, zoom: 2 },
  demo: { range: 0 },
} satisfies Playable
