// The alarm lamps, filmed over one loud shift. Bram tests a rivet driver on a
// scrap brute while two settlers play cards beside him. Unbroken fire takes the
// station alarm through every level; the lamps under the menu buttons follow it and
// say what the next ones cost. Then the bill: the prize in hand, and a Launch Bay that
// stays shut for 20 seconds. The next floor starts dark.
//
// The mark is sampled on every sim tick, so the run also asserts what an eye would
// see: lamps never disagree with the sim, and each new one calls out exactly once.
//
//   pnpm run build && pnpm exec vite preview --port 4899 --strictPort &
//   BASE_URL=http://localhost:4899 node e2e/feature-alarm-lamps.mjs
import { fileURLToPath } from 'node:url'
import { record } from './lib.mjs'

const W = 24
const H = 14
const at = (x, y) => ({ pos: { x, y }, prevPos: { x, y }, vel: { x: 0, y: 0 }, intent: { x: 0, y: 0 } })
const prop = (id, archetype, x, y, facing = 0) => ({ id, kind: 'interactable', archetype, ...at(x, y), speed: 0, radius: 0.4, facing })
const settler = (id, x, y, facing) => ({
  id, kind: 'npc', archetype: 'civilian', ...at(x, y), speed: 0, radius: 0.35, facing,
  health: { hp: 25, max: 25, iframes: 0 },
  status: { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 },
  ai: { mode: 'idle', faction: 'civ', home: { x, y }, thinkAt: 0, sightRange: 6 },
})

export const loudShift = () => ({
  v: 1, seed: 1, floor: 1, tick: 0, nextId: 20, alarm: 0, gameOver: false, hostile: false,
  mission: { template: 'steal', targetEntityId: 8, complete: false, exitUnlocked: false, description: 'Extract the specimen canister' },
  noises: [], events: [], rng: 1092533862, baseRng: 1,
  level: {
    rows: Array.from({ length: H }, (_, y) =>
      Array.from({ length: W }, (_, x) =>
        x === 19 && y === H - 1 ? 'E' : x === 0 || y === 0 || x === W - 1 || y === H - 1 ? '#' : '+').join('')),
    spawn: { x: 4.5, y: 4.5 },
    exit: { x: 19, y: H - 1 },
  },
  entities: [
    {
      id: 1, kind: 'player', archetype: 'player', ...at(4.5, 4.5), speed: 4.5, radius: 0.35, facing: 0,
      health: { hp: 120, max: 120, iframes: 0 },
      combat: { weapon: 'rivetDriver', cooldown: 0 },
      status: { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 },
      loadout: { inventory: [{ itemId: 'rivetDriver', qty: 1 }], activeSlot: 0 },
      playerCtl: { playerId: 0, abilityCooldown: 0, cash: 0, misdeedUntilTick: 0 },
    },
    // No will of his own, and more scrap than the shift has rivets.
    {
      id: 2, kind: 'npc', archetype: 'brute', ...at(13.5, 4.5), speed: 0, radius: 0.35, facing: Math.PI,
      health: { hp: 9999, max: 9999, iframes: 0 },
      status: { stun: 0, sleep: 0, hitFlashUntil: 0, cloakUntil: 0 },
    },
    prop(3, 'table', 9.5, 8.5),
    prop(4, 'chair', 8.5, 8.5, 0),
    prop(5, 'chair', 10.5, 8.5, Math.PI),
    settler(6, 8.5, 8.5, 0),
    settler(7, 10.5, 8.5, Math.PI),
    { id: 8, kind: 'pickup', archetype: 'pickup.canister', ...at(4.5, 8), speed: 0, radius: 0.3, facing: 0, pickup: { itemId: 'canister', qty: 1 } },
  ],
})

/** In-page, before tick 0: log the sim's level and the mark as drawn, per tick. */
const watchLamps = () => {
  const seen = (window.__lamps = [])
  const sample = () => {
    const w = window.__world
    const box = document.querySelector('[data-role="alarm"]')
    if (w && box && seen.at(-1)?.tick !== w.tick) {
      const lamps = [...box.querySelectorAll('[data-lamp]')]
      const dark = getComputedStyle(box).display === 'none'
      seen.push({
        tick: w.tick,
        floor: w.floor,
        alarm: w.alarm,
        lit: dark ? 0 : lamps.filter((l) => l.dataset.lit !== undefined).length,
        calling: lamps.map((l) => (l.dataset.new ? '!' : '.')).join(''),
        words: dark ? '' : box.innerText.trim(),
        line: document.querySelector('[data-mission-chip]')?.textContent ?? '',
      })
    }
    requestAnimationFrame(sample)
  }
  sample()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await record({
    name: 'feature-alarm-lamps',
    params: { mode: 'solo', e2e: '1', world: '@inline', script: 'alarmLamps', draft: 'off', zoom: '1.7' },
    beforeTicks: async (page) => {
      await page.waitForFunction(() => typeof window.__loadWorld === 'function', { timeout: 60000 })
      await page.evaluate(watchLamps)
      await page.evaluate((j) => window.__loadWorld(j), loudShift())
    },
    stills: [
      { tick: 50, label: '01-calm' },
      { tick: 520, label: '02-one' },
      { tick: 700, label: '03-one-words-gone' },
      { tick: 900, label: '04-two' },
      { tick: 1235, label: '05-three-lockdown' },
      { tick: 1420, label: '06-sealed-in' },
      { tick: 1960, label: '07-next-floor-dark' },
    ],
    readState: () => {
      const steps = []
      for (const s of window.__lamps) {
        const now = `${s.floor}: ${s.lit} ${s.words.replace(/\s+/g, ' ')}`.trim()
        if (steps.at(-1) !== now) steps.push(now)
      }
      const calls = [0, 1, 2].map((i) => window.__lamps.filter((s, k, all) => s.calling[i] === '!' && all[k - 1]?.calling[i] !== '!').length)
      return {
        tick: window.__world.tick,
        steps,
        calls,
        disagreed: window.__lamps.filter((s) => s.lit !== s.alarm).map((s) => `${s.tick}: sim ${s.alarm}, lamps ${s.lit}`),
        sealedLines: [...new Set(window.__lamps.filter((s) => /opens in|LOCKDOWN/.test(s.line)).map((s) => s.line.replace(/\d+s/, 'Ns')))],
      }
    },
    expect: (s) => {
      const want = [
        '1: 0',
        '1: 1 2 more alarms seal the Launch Bay',
        '1: 1',
        '1: 2 1 more alarm seals the Launch Bay',
        '1: 2',
        '1: 3',
        '2: 0',
      ]
      return [
        JSON.stringify(s.steps) !== JSON.stringify(want) && `the lamps told another story: ${JSON.stringify(s.steps)}`,
        s.calls.some((n) => n !== 1) && `each lamp should call once, got ${s.calls}`,
        s.disagreed.length > 0 && `lamps and sim disagreed: ${s.disagreed.slice(0, 5)}`,
        !s.sealedLines.some((l) => l.includes('LAUNCH BAY opens in')) && 'the bay never sealed on the prize',
      ].filter(Boolean)
    },
  })
}
