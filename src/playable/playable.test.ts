import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readDeepLink, overridesSave, wantsFreshBuild } from '../app/deepLink'
import { WEAPONS } from '../game/data/items'
import type { Entity } from '../game/entity'
import { hasFixture } from '../game/fixtures'
import { isSolidTile } from '../game/levelgen/level'
import { hasLineOfSight } from '../game/los'
import { deserializeWorld, serializeWorld } from '../game/serialize'
import { draftCards, draftLoadout, newDealPick } from '../game/systems/draft'
import { LOB_RADIUS } from '../game/systems/groups'
import { expectWorldEqual } from '../game/testkit'
import { emptyInput, type InputCmd, type SimEvent } from '../game/types'
import { tickWorld, type World } from '../game/world'
import { CHAR_FOOT_OFFSET } from '../render/anim'
import { fireLevel } from '../render/phosphorFire'
import { makeBot } from '../scenes/bot'
import { createFallReader, type Culprit } from '../ui/whatGotYou'
import { ENTRY_FILES, findPlayable, PLAYABLES } from './registry'
import { buildPlayWorld } from './start'
import { playHref, SECTIONS, shotPath, type Playable } from './types'

// Every scenario on the start menu's Test scenarios list: the registry is
// sound, every world boots the way `?play=<id>` boots it, replays identically
// from the same inputs, and plays the beat its card promises. The demo bot is
// the same one the screenshot capture drives (scripts/playable/capture.mjs),
// so the picture on the card is a tick of the run asserted here.

const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url))
const GENERATORS = readdirSync(fileURLToPath(new URL('../../scripts/playable/', import.meta.url)))
  .filter((f) => f.endsWith('.mts') && f !== 'lib.mts')
  .map((f) => f.replace(/\.mts$/, ''))

const player = (w: World) => w.entities.find((e) => e.playerCtl)!

/** Drive a scenario with its demo bot for `n` ticks, collecting every event. */
const run = (p: Playable, n: number, w: World = buildPlayWorld(p.start)): { w: World; events: SimEvent[]; ticks: { t: number; w: World }[] } => {
  const bot = makeBot(p.demo ?? { range: 0 })
  const events: SimEvent[] = []
  for (let i = 0; i < n; i++) {
    tickWorld(w, new Map([[0, bot(w)]]))
    events.push(...w.events)
  }
  return { w, events, ticks: [] }
}

/** Run, calling `each` after every tick (for per-tick observations). */
const watch = (p: Playable, n: number, each: (w: World) => void): World => {
  const w = buildPlayWorld(p.start)
  const bot = makeBot(p.demo ?? { range: 0 })
  for (let i = 0; i < n; i++) {
    tickWorld(w, new Map([[0, bot(w)]]))
    each(w)
  }
  return w
}

const entry = (id: string): Playable => {
  const p = findPlayable(id)
  if (!p) throw new Error(`no playable ${id}`)
  return p
}

describe('the playable registry', () => {
  it('has unique kebab-case ids, each matching its entry file', () => {
    const ids = PLAYABLES.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBeGreaterThanOrEqual(10)
    for (const { file, entry: p } of ENTRY_FILES) {
      expect(p.id, file).toBe(file)
      expect(p.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/)
    }
  })

  it('gives every card a title, subtitle, what it tests, what to look for, tags and a known section', () => {
    for (const p of PLAYABLES) {
      for (const text of [p.title, p.subtitle, p.tests, p.lookFor]) expect(text.trim().length, p.id).toBeGreaterThan(0)
      expect(p.subtitle.length, `${p.id}: a subtitle is one short line`).toBeLessThanOrEqual(60)
      expect(p.tags.length, p.id).toBeGreaterThan(0)
      expect(Object.keys(SECTIONS), p.id).toContain(p.section)
      expect(Number.isInteger(p.shot.tick) && p.shot.tick >= 0, p.id).toBe(true)
    }
  })

  it('lists sections in order, New first', () => {
    const order = Object.keys(SECTIONS)
    const seen = PLAYABLES.map((p) => order.indexOf(p.section))
    expect([...seen].sort((a, b) => a - b)).toEqual(seen)
  })

  it('ships a screenshot for every card, and nothing else in public/playable', () => {
    for (const p of PLAYABLES) expect(existsSync(PUBLIC + shotPath(p.id)), `${p.id}: run scripts/playable/capture.mjs ${p.id}`).toBe(true)
    const files = readdirSync(PUBLIC + 'playable').sort()
    expect(files).toEqual(PLAYABLES.map((p) => `${p.id}.webp`).sort())
  })

  it('names a shipped fixture for every fixture start, and a registry entry for every authored-world generator', () => {
    for (const p of PLAYABLES) if (p.start.kind === 'fixture') expect(hasFixture(p.start.fixture), p.id).toBe(true)
    const fixtures = PLAYABLES.flatMap((p) => (p.start.kind === 'fixture' ? [p.start.fixture] : []))
    for (const g of GENERATORS) expect(fixtures, `scripts/playable/${g}.mts writes a world no entry plays`).toContain(g)
  })

  it('links each card to ?play=<id>, relative to the page, and that link overrides the save', () => {
    expect(playHref('quickdraw')).toBe('./?play=quickdraw')
    expect(new URL(playHref('wall-kill'), 'https://x.test/betas/test-scenarios/').href).toBe(
      'https://x.test/betas/test-scenarios/?play=wall-kill',
    )
    const link = readDeepLink(new URLSearchParams('play=quickdraw'))
    expect(link.play).toBe('quickdraw')
    expect(overridesSave(link)).toBe(true)
    expect(wantsFreshBuild(link)).toBe(true)
    expect(findPlayable('no-such-scenario')).toBeUndefined()
    expect(findPlayable('__proto__')).toBeUndefined()
  })
})

describe.each(PLAYABLES.map((p) => [p.id, p] as const))('playable %s', (_id, p) => {
  it('boots into one player on open ground', () => {
    const w = buildPlayWorld(p.start)
    const players = w.entities.filter((e) => e.playerCtl)
    expect(players).toHaveLength(1)
    for (const e of w.entities) {
      if (e.kind !== 'npc' && e.kind !== 'player') continue
      const tx = Math.floor(e.pos.x)
      const ty = Math.floor(e.pos.y)
      expect(isSolidTile(w.level, tx, ty), `${e.archetype}#${e.id} inside a wall at ${tx},${ty}`).toBe(false)
    }
    expect(players[0].combat?.weapon).toBeTruthy()
  })

  it('builds the same world every time, and survives the save round trip ?play= takes', () => {
    const a = buildPlayWorld(p.start)
    expectWorldEqual(a, buildPlayWorld(p.start))
    const json = serializeWorld(a)
    expect(serializeWorld(deserializeWorld(JSON.parse(JSON.stringify(json))))).toEqual(json)
  })

  it('replays its demo identically, through the screenshot tick and past it, and a mid-run save-and-reload changes nothing', () => {
    const n = p.shot.tick + 90
    const a = run(p, n).w
    expectWorldEqual(a, run(p, n).w)
    const half = Math.floor(n / 2)
    const split = run(p, half).w
    // The bot keeps a little state (its route leg), so the resumed half is
    // compared against a straight run with a fresh bot from the same tick.
    const resumed = run(p, n - half, deserializeWorld(serializeWorld(split))).w
    const straight = run(p, n - half, run(p, half).w).w
    expect(serializeWorld(resumed)).toEqual(serializeWorld(straight))
  })
})

describe('each New scenario plays the beat its card promises', () => {
  it('three-duds: nothing on the wall works, 200 scrip buys twice, and one of the new ones does', () => {
    const p = entry('three-duds')
    const w = buildPlayWorld(p.start)
    const ctl = player(w).playerCtl!
    const works = () => draftCards(ctl.draft!.offer, draftLoadout(player(w))).some((c) => c.verdict?.kind === 'live')
    const tick = (cmd: Partial<InputCmd> = {}) => tickWorld(w, new Map([[0, { ...emptyInput(), ...cmd }]]))
    for (let i = 0; i < p.shot.tick; i++) tick()
    expect([ctl.cash, works()]).toEqual([200, false])
    const found: boolean[] = []
    for (const left of [140, 20, 20]) {
      tick({ draftPick: newDealPick(ctl.draft!) })
      expect(ctl.cash).toBe(left)
      found.push(works())
    }
    expect(found).toContain(true)
  })

  it('hurt-one: a brute and something soft are on one line, and the brute has felt it', () => {
    const p = entry('hurt-one')
    const w = buildPlayWorld(p.start)
    const bot = makeBot(p.demo!)
    for (let i = 0; i < p.shot.tick; i++) tickWorld(w, new Map([[0, bot(w)]]))
    const { a, b } = player(w).playerCtl!.tether!
    expect([a, b].map((id) => w.byId.get(id!)!.archetype).sort()).toEqual(['brute', 'sporeling'])
  })

  it('quickdraw: every diver that engages holds fire for its 16-tick draw', () => {
    const p = entry('quickdraw')
    const engagedAt = new Map<number, number>()
    const firstShot = new Map<number, number>()
    const prevMode = new Map<number, string | undefined>()
    const prevCd = new Map<number, number>()
    watch(p, 220, (w) => {
      for (const e of w.entities) {
        if (e.archetype !== 'drowner' || e.dead) continue
        const t = w.tick - 1
        if (e.ai?.mode === 'aggro' && prevMode.get(e.id) !== 'aggro' && !engagedAt.has(e.id)) engagedAt.set(e.id, t)
        const cd = e.combat?.cooldown ?? 0
        if (cd > (prevCd.get(e.id) ?? 0) && !firstShot.has(e.id)) firstShot.set(e.id, t)
        prevMode.set(e.id, e.ai?.mode)
        prevCd.set(e.id, cd)
      }
    })
    expect(engagedAt.size, 'at least two divers spot the player').toBeGreaterThanOrEqual(2)
    for (const [id, t] of engagedAt) {
      const shot = firstShot.get(id)
      if (shot !== undefined) expect(shot - t, `drowner#${id}`).toBeGreaterThanOrEqual(16)
    }
    expect(firstShot.size, 'somebody gets a shot off').toBeGreaterThan(0)
    // The card's picture lands inside a draw: some diver engaged at most 16 ticks before it.
    expect([...engagedAt.values()].some((t) => p.shot.tick >= t && p.shot.tick < t + 16)).toBe(true)
  })

  it('boss-crouch: the picture is of a crouch, stood still it lands, and stepped out of it does not', () => {
    const p = entry('boss-crouch')
    let crouchedAt = -1
    watch(p, p.shot.tick, (w) => {
      const a = w.entities.find((e) => e.archetype === 'boss')?.ai?.attack
      if (a?.phase === 'windup') crouchedAt = w.tick
    })
    expect(crouchedAt).toBe(p.shot.tick)
    for (const steps of [false, true]) {
      const w = buildPlayWorld(p.start)
      const boss = w.entities.find((e) => e.archetype === 'boss')!
      boss.ai!.summonAt = 1_000_000 // her and it, and nothing underfoot
      for (let i = 0; i < 400 && boss.ai!.attack?.phase !== 'windup'; i++) tickWorld(w, new Map([[0, emptyInput()]]))
      const hp = player(w).health!.hp
      const across = { moveX: -Math.sin(boss.facing), moveY: Math.cos(boss.facing) }
      for (let i = 0; i < 30; i++) tickWorld(w, new Map([[0, { ...emptyInput(), ...(steps && boss.ai!.attack?.phase === 'windup' ? across : {}) }]]))
      expect(player(w).health!.hp < hp, steps ? 'stepped aside' : 'stood still').toBe(!steps)
    }
  })

  it('hard-hits: shotgun volleys kill the sleepers one by one, the first just before the picture', () => {
    const p = entry('hard-hits')
    const { events, w } = run(p, 120)
    const deaths = events.filter((e) => e.type === 'death')
    expect(deaths.length).toBeGreaterThanOrEqual(4)
    expect(player(w).health!.hp).toBe(player(w).health!.max)
    expect(player(w).combat!.weapon).toBe('scatterFunnel')
  })

  it('hard-hits: a kill lands within 10 ticks before the screenshot tick', () => {
    const p = entry('hard-hits')
    const deathTicks: number[] = []
    watch(p, p.shot.tick, (w) => {
      if (w.events.some((e) => e.type === 'death')) deathTicks.push(w.tick - 1)
    })
    expect(deathTicks.some((t) => p.shot.tick - t > 0 && p.shot.tick - t <= 10)).toBe(true)
  })

  it('what-got-you: stand still, go down, and all three are on the list with the brute on top', () => {
    const p = entry('what-got-you')
    const readFall = createFallReader()
    let fall: readonly Culprit[] | undefined
    let fellAt = 0
    watch(p, 400, (w) => {
      fall = readFall({ self: player(w), tick: w.tick, runEpoch: 1, events: w.events })
      if (player(w).playerCtl!.downed) fellAt ||= w.tick
    })
    expect(fellAt).toBeGreaterThan(p.shot.tick)
    expect(fellAt).toBeLessThan(300)
    expect(fall!.map((c) => c.by)).toEqual(['brute', 'sporeling', 'cinder'])
    expect(fall!.filter((c) => c.last)).toHaveLength(1)
    expect(fall!.reduce((sum, c) => sum + c.hp, 0)).toBe(168)
  })

  it('cornered: they back into the corner and hold still for the picture, then run for the gap', () => {
    const p = entry('cornered')
    const corner = { x: 18.65, y: 5.35 }
    const turns = new Map<number, number>()
    const heading = new Map<number, { x: number; y: number }>()
    const spread: number[] = []
    let atPicture: { mode?: string; toCorner: number; toPlayer: number }[] = []
    let through = 0
    watch(p, 520, (w) => {
      const mites = w.entities.filter((e) => e.archetype === 'sporeling' && !e.dead)
      expect(mites).toHaveLength(3)
      for (const e of mites) {
        const step = { x: e.pos.x - e.prevPos.x, y: e.pos.y - e.prevPos.y }
        const was = heading.get(e.id)
        if (was && step.x * was.x + step.y * was.y < -0.0002) turns.set(e.id, (turns.get(e.id) ?? 0) + 1)
        heading.set(e.id, step)
      }
      if (w.tick > p.shot.tick - 5 && w.tick <= p.shot.tick + 5) spread.push(...mites.map((e) => Math.hypot(e.pos.x - e.prevPos.x, e.pos.y - e.prevPos.y)))
      if (w.tick === p.shot.tick) {
        const me = player(w)
        atPicture = mites.map((e) => ({
          mode: e.ai?.mode,
          toCorner: Math.hypot(e.pos.x - corner.x, e.pos.y - corner.y),
          toPlayer: Math.hypot(e.pos.x - me.pos.x, e.pos.y - me.pos.y),
        }))
      }
      through = Math.max(through, mites.filter((e) => e.pos.y < 5).length)
    })
    // The picture: all three packed into the corner, scared, with the player near.
    expect(atPicture).toHaveLength(3)
    for (const m of atPicture) {
      expect(m.mode).toBe('flee')
      expect(m.toCorner).toBeLessThan(1)
      expect(m.toPlayer).toBeLessThan(5)
    }
    // Standing, not shaking: hardly a step in the ten ticks around it.
    expect(Math.max(...spread)).toBeLessThan(0.03)
    // Over the whole demo nobody jitters: before the fix one of them turned round 351 times.
    for (const n of turns.values()) expect(n).toBeLessThan(25)
    // And coming round the far side sends all three of them out at the gap.
    expect(through).toBe(3)
  })

  it('spore-hatch: the hatch bursts, the doorway fills, and you are in it for the picture; then it thins out by itself', () => {
    const p = entry('spore-hatch')
    const cells = (w: World): string[] => w.entities.filter((e) => e.archetype === 'spore' && !e.dead).map((e) => `${Math.floor(e.pos.x)},${Math.floor(e.pos.y)}`)
    let burst = -1
    let atPicture: string[] = []
    let me = ''
    const w = watch(p, 320, (w) => {
      if (burst < 0 && cells(w).length > 0) burst = w.tick
      if (w.tick !== p.shot.tick) return
      atPicture = cells(w)
      me = `${Math.floor(player(w).pos.x)},${Math.floor(player(w).pos.y)}`
      expect(w.entities.find((e) => e.door)!.door!.open).toBe(true)
    })
    expect(burst).toBeGreaterThan(0)
    expect(burst).toBeLessThan(p.shot.tick - 30)
    expect(atPicture.length).toBeGreaterThan(12)
    expect(atPicture).toContain('9,5') // the doorway
    expect(atPicture).toContain(me)
    expect(cells(w)).toEqual([])
    expect(w.entities.some((e) => e.archetype === 'fire')).toBe(false)
  })

  it('spore-hatch: run through it and lose about an eighth of your bar; were it the fire it used to look like, all of it', () => {
    const through = (alight: boolean): number => {
      const w = buildPlayWorld(entry('spore-hatch').start)
      const [open, walk] = [makeBot(entry('spore-hatch').demo!), makeBot({ range: 0, route: [{ x: 13, y: 5.5 }] })]
      for (const e of w.entities) if (e.ai) e.dead = true // nobody else has a hand in it
      const me = player(w)
      me.health = { hp: 1000, max: 1000, iframes: 0 }
      for (let i = 0; i < 34; i++) tickWorld(w, new Map([[0, open(w)]]))
      expect(me.health.hp).toBe(1000) // clear of your own blast
      if (alight) for (const e of w.entities.filter((e) => e.spore)) Object.assign(e, { archetype: 'fire', spore: undefined, fire: { fuel: e.spore!.fuel } })
      let lost = 0
      for (let i = 0; i < 900; i++) {
        const before = me.health.hp
        tickWorld(w, new Map([[0, walk(w)]]))
        lost += Math.max(0, before - me.health.hp)
      }
      expect(me.pos.x).toBeGreaterThan(12)
      return lost
    }
    expect(through(false)).toBeGreaterThan(5)
    expect(through(false)).toBeLessThan(24)
    expect(through(true)).toBeGreaterThan(player(buildPlayWorld(entry('spore-hatch').start)).health!.max)
  })

  it('burning-low: they come through the fire at you, one of them is in it for the picture, and none gets to you', () => {
    const p = entry('burning-low')
    const alight = (w: World): Set<string> => new Set(w.entities.filter((e) => e.fire && !e.dead).map((e) => `${Math.floor(e.pos.x)},${Math.floor(e.pos.y)}`))
    const inIt = new Set<string>()
    let atPicture: string[] = []
    let [out, crossedAt] = [-1, -1]
    const w = watch(p, 420, (w) => {
      const cells = alight(w)
      if (cells.size === 0 && out < 0) out = w.tick
      if (crossedAt < 0 && player(w).pos.x > 8) crossedAt = w.tick
      const there = w.entities.filter((e) => e.ai && !e.dead && cells.has(`${Math.floor(e.pos.x)},${Math.floor(e.pos.y)}`)).map((e) => e.archetype)
      for (const who of there) inIt.add(who)
      if (w.tick === p.shot.tick) atPicture = there
    })
    expect([...inIt].sort()).toEqual(['brute', 'mutant', 'sporeling'])
    expect(atPicture).toEqual(['brute'])
    expect(out).toBeGreaterThan(p.shot.tick + 100)
    expect(crossedAt).toBeGreaterThan(out)
    expect(player(w).pos.x).toBeGreaterThan(12)
    expect(player(w).health!.hp).toBe(player(w).health!.max)
  })

  it('burning-low: nearly out is not out: step in a second early and it takes your whole bar; wait for the dark and it takes nothing', () => {
    /** What it costs to stand at the edge of it until `from`, and then walk through. */
    const cost = (from: number): number => {
      const w = buildPlayWorld(entry('burning-low').start)
      for (const e of w.entities) if (e.ai) e.dead = true
      const me = player(w)
      const [wait, go] = [7.4, 13].map((x) => makeBot({ range: 0, route: [{ x, y: 4.5 }] }))
      let lost = 0
      for (let i = 0; i < 900; i++) {
        const before = me.health!.hp
        tickWorld(w, new Map([[0, (w.tick < from ? wait : go)(w)]]))
        lost += Math.max(0, before - me.health!.hp)
      }
      expect(me.pos.x).toBeGreaterThan(12)
      return lost
    }
    const fuel = buildPlayWorld(entry('burning-low').start).entities.find((e) => e.fire)!.fire!.fuel
    expect(fireLevel(100, 30), 'the picture a second before the end').toBe(0)
    const all = player(buildPlayWorld(entry('burning-low').start)).health!.max
    for (const early of [200, 60, 30, 6]) expect(cost(fuel - early), `${early} ticks early`).toBe(all)
    expect(cost(fuel)).toBe(0)
  })

  it('crooked-doors: through all three doorways on a held stick, clipping every frame and hanging on none', () => {
    const p = entry('crooked-doors')
    const doors = [{ x: 8.5, y: 4.5 }, { x: 14.5, y: 8.5 }, { x: 20.5, y: 3.5 }]
    const passed: number[] = []
    let [hung, run, miteThrough] = [0, 0, false]
    let atPicture = Infinity
    watch(p, 200, (w) => {
      const me = player(w)
      run = Math.hypot(me.pos.x - me.prevPos.x, me.pos.y - me.prevPos.y) < 0.002 ? run + 1 : 0
      if (passed.length < 3) hung = Math.max(hung, run)
      const next = doors[passed.length]
      if (next && Math.floor(me.pos.x) === Math.floor(next.x) && Math.floor(me.pos.y) === Math.floor(next.y)) passed.push(w.tick)
      if (w.tick === p.shot.tick) atPicture = Math.hypot(me.pos.x - doors[0].x, me.pos.y - doors[0].y)
      miteThrough ||= w.entities.some((e) => e.archetype === 'sporeling' && e.pos.x > 9)
    })
    expect(passed).toHaveLength(3)
    // Before the fix it hung on the first frame until the brood had finished.
    expect(hung).toBeLessThanOrEqual(3)
    expect(atPicture, 'the picture: in the first doorway').toBeLessThan(1.3)
    expect(miteThrough, 'and the brood comes after').toBe(true)
  })

  it('side-doors: boots level with the first doorway, one key held, and through all three', () => {
    const p = entry('side-doors')
    const doors = [9, 15, 21]
    const row = 4.5
    const right = { ...emptyInput(), moveX: 1 }
    /** Doorways gone through with the boots drawn `drop` tiles below the body, and the longest wait on the way. */
    const holdRight = (drop: number): { through: number; hung: number } => {
      const w = buildPlayWorld(p.start)
      const me = player(w)
      expect(me.pos.y + CHAR_FOOT_OFFSET, 'the save lines the boots up with the doorways').toBeCloseTo(row, 9)
      me.pos.y = me.prevPos.y = row - drop
      let [hung, still] = [0, 0]
      for (let t = 0; t < 130; t++) {
        tickWorld(w, new Map([[0, right]]))
        still = me.pos.x - me.prevPos.x < 0.002 ? still + 1 : 0
        if (me.pos.x < 22) hung = Math.max(hung, still)
      }
      return { through: doors.filter((x) => me.pos.x > x + 1).length, hung }
    }
    expect(holdRight(CHAR_FOOT_OFFSET)).toEqual({ through: 3, hung: 0 })
    // What the same aim got you when boots were drawn half a tile down: a face full of frame.
    expect(holdRight(0.5)).toEqual({ through: 0, hung: expect.any(Number) })

    // The picture: running for the last doorway, the shot on its way, the brood strung out behind it.
    let seen = { me: 0, shot: 0, mites: [] as number[] }
    let shotThrough = 0
    watch(p, 260, (w) => {
      const xs = (keep: (e: Entity) => boolean): number[] => w.entities.filter((e) => !e.dead && keep(e)).map((e) => e.pos.x)
      const shots = xs((e) => e.kind === 'projectile')
      const mites = xs((e) => e.archetype === 'sporeling')
      if (w.tick === p.shot.tick) seen = { me: player(w).pos.x, shot: shots[0], mites }
      for (const x of shots) if (x < 21 && player(w).pos.x > 22) shotThrough++
    })
    expect(seen.mites).toHaveLength(3)
    expect(seen.me).toBeGreaterThan(seen.shot)
    expect(seen.shot).toBeGreaterThan(Math.max(...seen.mites))
    expect(Math.min(...seen.mites), 'one of them in the middle doorway').toBeLessThan(16)
    expect(shotThrough, 'and shots go back through the last doorway').toBeGreaterThan(0)
  })

  it('wall-kill: all three die standing against the east bulkhead', () => {
    const p = entry('wall-kill')
    const { events, w } = run(p, 200)
    const deaths = events.filter((e): e is Extract<SimEvent, { type: 'death' }> => e.type === 'death')
    expect(deaths).toHaveLength(3)
    for (const d of deaths) expect(isSolidTile(w.level, Math.floor(d.x) + 1, Math.floor(d.y)), `death at ${d.x},${d.y}`).toBe(true)
  })

  it('grenade-cluster: one throw, one explosion, four deaths on the same tick', () => {
    const p = entry('grenade-cluster')
    const perTick: { explosions: number; deaths: number }[] = []
    watch(p, 100, (w) =>
      perTick.push({
        explosions: w.events.filter((e) => e.type === 'explosion').length,
        deaths: w.events.filter((e) => e.type === 'death').length,
      }),
    )
    const blast = perTick.findIndex((t) => t.explosions > 0)
    expect(perTick.filter((t) => t.explosions > 0)).toHaveLength(1)
    expect(perTick[blast].deaths).toBe(4)
    expect(p.shot.tick - blast).toBeGreaterThan(0)
    expect(p.shot.tick - blast, "the bodies are still in the air").toBeLessThanOrEqual(16)
  })

  it('incoming: the picture has two shells in the air over the player, one from a gun that cannot see them', () => {
    const p = entry('incoming')
    const shots: { from: number; at: number; lands: number; near: number }[] = []
    const w = watch(p, p.shot.tick, (w) => {
      for (const e of w.events) {
        if (e.type !== 'lob') continue
        const me = player(w).pos
        shots.push({ from: e.entityId, at: w.tick, lands: w.tick + e.ticks - 1, near: Math.hypot(e.tx - me.x, e.ty - me.y) })
      }
    })
    expect(shots).toHaveLength(2)
    expect(new Set(shots.map((s) => s.from)).size).toBe(2)
    for (const s of shots) {
      expect(s.lands).toBeGreaterThan(p.shot.tick)
      expect(s.near).toBeLessThan(LOB_RADIUS)
    }
    const me = player(w).pos
    const sees = shots.map(({ from }) => hasLineOfSight(w.level, w.byId.get(from)!.pos.x, w.byId.get(from)!.pos.y, me.x, me.y))
    expect(sees).toEqual([true, false])
  })

  it('skid-lane: the demo sprints and stops dead in four directions, and the picture is a stop', () => {
    const p = entry('skid-lane')
    const stops: number[] = []
    let moving = false
    let prev = { x: 0, y: 0 }
    const w = watch(p, 520, (w) => {
      const me = player(w)
      const v = Math.hypot(me.pos.x - prev.x, me.pos.y - prev.y)
      if (moving && v < 0.01) stops.push(w.tick - 1)
      moving = v > 0.1
      prev = { ...me.pos }
    })
    expect(stops.length, `stops ${stops}`).toBeGreaterThanOrEqual(4)
    expect(stops.some((t) => p.shot.tick >= t && p.shot.tick - t <= 6), `stops ${stops}`).toBe(true)
    expect(w.entities.filter((e) => e.kind === 'npc')).toHaveLength(0)
  })

  it('cast-parade: twelve walkers pace their lanes for a minute and nobody turns on the player', () => {
    const p = entry('cast-parade')
    const minX = new Map<number, number>()
    const maxX = new Map<number, number>()
    let aggro = false
    const w = watch(p, 1800, (w) => {
      for (const e of w.entities) {
        if (e.kind !== 'npc') continue
        if (e.ai?.mode === 'aggro') aggro = true
        minX.set(e.id, Math.min(minX.get(e.id) ?? Infinity, e.pos.x))
        maxX.set(e.id, Math.max(maxX.get(e.id) ?? -Infinity, e.pos.x))
      }
    })
    const cast = w.entities.filter((e) => e.kind === 'npc')
    expect(cast).toHaveLength(12)
    expect(aggro).toBe(false)
    expect(cast.every((e) => !e.dead)).toBe(true)
    for (const e of cast) expect(maxX.get(e.id)! - minX.get(e.id)!, `${e.archetype} walked its lane`).toBeGreaterThan(6)
    expect(player(w).health!.hp).toBe(player(w).health!.max)
  })

  it('hive-spire: the spire buds a mite at the player standing near it, before the picture', () => {
    const p = entry('hive-spire')
    const buds: number[] = []
    watch(p, 200, (w) => {
      if (w.events.some((e) => e.type === 'hiveSpawn')) buds.push(w.tick - 1)
    })
    expect(buds.length).toBeGreaterThan(0)
    expect(buds[0]).toBeLessThan(p.shot.tick)
    expect(p.shot.tick - buds[0]).toBeLessThanOrEqual(8)
  })

  it('drowner-reel: the divers soak hits at range without dying, and one is hit just before the picture', () => {
    const p = entry('drowner-reel')
    const hitTicks: number[] = []
    const w = watch(p, 150, (w) => {
      for (const e of w.events) if (e.type === 'hit' && w.byId.get(e.targetId)?.archetype === 'drowner') hitTicks.push(w.tick - 1)
    })
    expect(hitTicks.length).toBeGreaterThanOrEqual(4)
    expect(w.entities.filter((e) => e.archetype === 'drowner' && !e.dead)).toHaveLength(3)
    expect(hitTicks.some((t) => p.shot.tick > t && p.shot.tick - t <= 6)).toBe(true)
  })

  it('beasts-bite: the beasts close and bite the player, every one armed by nature', () => {
    const p = entry('beasts-bite')
    const w0 = buildPlayWorld(p.start)
    for (const e of w0.entities.filter((e) => e.kind === 'npc'))
      expect(WEAPONS[e.combat!.weapon]?.natural, `${e.archetype} wields ${e.combat!.weapon}`).toBe(true)
    const bitten: number[] = []
    const w = watch(p, 200, (w) => {
      if (w.events.some((e) => e.type === 'hit' && w.byId.get(e.targetId)?.playerCtl)) bitten.push(w.tick - 1)
    })
    expect(bitten.length).toBeGreaterThan(3)
    expect(bitten[0]).toBeLessThanOrEqual(p.shot.tick)
    expect(player(w).dead ?? false).toBe(false)
  })

  it('props-room: the eight regenerated props stand in one quiet room', () => {
    const p = entry('props-room')
    const { w } = run(p, 300)
    const props = new Set(w.entities.filter((e) => e.kind === 'interactable').map((e) => e.archetype))
    for (const a of ['vending', 'cryoTerminal', 'tv', 'locker', 'cabinet', 'toilet', 'desk', 'bench']) expect(props, a).toContain(a)
    expect(w.entities.filter((e) => e.kind === 'npc')).toHaveLength(0)
    expect(player(w).health!.hp).toBe(player(w).health!.max)
  })

  it('rivet-driver-mods: the modded Rivet Driver freezes, burns or shocks what it hits, by the picture', () => {
    const p = entry('rivet-driver-mods')
    const { w } = run(p, p.shot.tick)
    const gun = player(w).loadout!.inventory[0]
    expect(gun.itemId).toBe('rivetDriver')
    expect(gun.mods!.map((m) => m.id)).toEqual(['frost', 'incendiary', 'shock', 'homing', 'heavy'])
    const struck = w.entities.filter((e) => e.archetype === 'mutant' && e.fx && ['frozen', 'burning', 'electrified'].some((k) => k in e.fx!))
    expect(struck.length).toBeGreaterThan(0)
  })
})
