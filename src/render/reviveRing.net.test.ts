// The same ring on a guest's phone, where nobody says how long anything takes.
//
// The host's phone reads the true counters; each guest works them out from a
// flag and some positions, ten times a second. These tests put both phones side
// by side over the real sessions and measure how far the guess strays, then take
// away what the guess stands on and check that it says so.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { REVIVE_TICKS } from '../game/systems/interaction'
import { mulberry32 } from '../game/rng'
import { BLEED_TICKS, type ReviveRing } from './reviveRing'
import { campfire, type Campfire, type Guest } from './reviveTestkit'

/** What a ring shows, in ticks of its own clock. */
const ticksOf = (r: ReviveRing): number | undefined =>
  r.amount === undefined ? undefined : r.amount * (r.fate === 'helped' ? REVIVE_TICKS : BLEED_TICKS)

/** How far a guest's ring is from the host's right now, in ticks. */
const drift = (fire: Campfire, g: Guest, id: number): number | undefined => {
  const truth = fire.truth.ring(id)
  const guess = g.ring(id)
  if (!truth || !guess || truth.fate !== guess.fate) return undefined
  const [a, b] = [ticksOf(truth), ticksOf(guess)]
  return a === undefined || b === undefined ? undefined : Math.abs(a - b)
}

afterEach(() => void vi.useRealTimers())

describe('a guest watches a friend go down', () => {
  it('and shows the same ring as the host, a tick or three behind', async () => {
    const fire = await campfire(2)
    const [fallen, bystander] = fire.guests
    fire.place(fire.host.self, 5)
    fire.place(fallen.body(), 0)
    fire.place(bystander.body(), -5)
    await fire.run(10)
    fire.fell(fallen.body())
    const id = fallen.body().id
    await fire.run(6)
    for (const g of [fallen, bystander]) {
      expect(g.ring(id)!.fate).toBe('waking')
      expect(drift(fire, g, id)).toBeLessThanOrEqual(4)
    }
    fire.place(fire.host.self, 1)
    await fire.run(60)
    for (const g of [fallen, bystander]) {
      expect(g.ring(id)!.fate).toBe('helped')
      expect(drift(fire, g, id)).toBeLessThanOrEqual(4)
    }
    await fire.run(40)
    for (const g of [fallen, bystander]) {
      expect(g.ring(id)).toBeUndefined()
      expect(g.beats()).toEqual(['up'])
    }
  })

  it('and is the one doing the helping: their own ring fills under their own feet', async () => {
    const fire = await campfire(1)
    const [helper] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(helper.body(), -4)
    await fire.run(10)
    fire.fell(fire.host.self)
    helper.pad.cmd = { moveX: 1 }
    await fire.run(20) // 4.5 tiles a second: 3 tiles closer
    helper.pad.cmd = {}
    await fire.run(30)
    const id = fire.host.self.id
    expect(helper.ring(id)!.fate).toBe('helped')
    expect(drift(fire, helper, id)).toBeLessThanOrEqual(4)
    helper.pad.cmd = { moveX: -1 }
    await fire.run(20)
    expect(helper.ring(id)!.fate).toBe('waking')
    expect(helper.beats()).toEqual(['lost'])
  })

  it('never sees the ring close before the host says it has', async () => {
    const fire = await campfire(1)
    const [g] = fire.guests
    g.lag = 12
    fire.place(fire.host.self, 0)
    fire.place(g.body(), 1)
    await fire.run(20)
    fire.fell(fire.host.self)
    let most = 0
    await fire.run(115, () => (most = Math.max(most, g.ring(fire.host.self.id)?.amount ?? 0)))
    expect(most).toBeGreaterThan(0.9)
    expect(most).toBeLessThan(1)
    expect(g.beats()).toEqual(['up'])
  })
})

describe('two guests down, one host standing', () => {
  it('both phones call it an emergency, and one revive ends it on both', async () => {
    const fire = await campfire(2)
    const [a, b] = fire.guests
    fire.place(a.body(), 0)
    fire.place(b.body(), 0, 3)
    fire.place(fire.host.self, 5)
    await fire.run(10)
    fire.fell(a.body())
    fire.fell(b.body())
    await fire.run(6)
    const [ia, ib] = [a.body().id, b.body().id]
    for (const g of [a, b]) expect([g.ring(ia)!.fate, g.ring(ib)!.fate]).toEqual(['dying', 'dying'])
    fire.place(fire.host.self, 1)
    await fire.run(REVIVE_TICKS + 6)
    for (const g of [a, b]) {
      expect(g.ring(ia)).toBeUndefined()
      expect(g.ring(ib)!.fate).toBe('waking')
      expect(drift(fire, g, ib)).toBeLessThanOrEqual(4)
    }
  })

  it('and nobody comes: both phones watch the same friend go', async () => {
    const fire = await campfire(2)
    const [a, b] = fire.guests
    fire.place(a.body(), 0)
    fire.place(b.body(), 0, 3)
    fire.place(fire.host.self, 5)
    await fire.run(10)
    fire.fell(a.body())
    await fire.run(30)
    fire.fell(b.body())
    a.body().playerCtl!.downed!.bleedTicks = 40
    const id = a.body().id
    await fire.run(46)
    expect(b.ring(id)).toBeUndefined()
    expect(b.beats()).toEqual(['gone'])
    expect(b.ring(b.body().id)!.fate).toBe('waking')
  })
})

describe('when the guess has nothing to stand on', () => {
  it('a late joiner knows who is dying and does not say how soon', async () => {
    const fire = await campfire(2)
    const [a, b] = fire.guests
    fire.place(a.body(), 0)
    fire.place(b.body(), 0, 3)
    fire.place(fire.host.self, 5)
    await fire.run(10)
    fire.fell(a.body())
    fire.fell(b.body())
    await fire.run(300)
    const late = await fire.sitDown()
    fire.place(late.body(), -5)
    await fire.run(10)
    const ring = late.ring(a.body().id)!
    expect(ring.fate).toBe('dying')
    expect(ring.amount).toBeUndefined()
    // Help that arrives while they watch is something they do know about.
    fire.place(late.body(), 1)
    await fire.run(33)
    expect(late.ring(a.body().id)!.fate).toBe('helped')
    expect(drift(fire, late, a.body().id)).toBeLessThanOrEqual(4)
    // Help that was there first is not.
    const later = await fire.sitDown()
    fire.place(later.body(), -5)
    await fire.run(4)
    expect(later.ring(a.body().id)).toMatchObject({ fate: 'helped' })
    expect(later.ring(a.body().id)!.amount).toBeUndefined()
  })

  it('a second of silence: the count carries on, and is still close when the link is back', async () => {
    const fire = await campfire(1)
    const [g] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), -5)
    await fire.run(10)
    fire.fell(fire.host.self)
    await fire.run(60)
    const id = fire.host.self.id
    g.cut = g.lossy = true
    await fire.run(30)
    expect(drift(fire, g, id)).toBeLessThanOrEqual(4)
    g.cut = false
    await fire.run(6)
    expect(drift(fire, g, id)).toBeLessThanOrEqual(4)
  })

  it('a helper who comes and goes inside that second costs the guess no more than the second', async () => {
    const fire = await campfire(2)
    const [g, helper] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), -5)
    fire.place(helper.body(), 5)
    await fire.run(10)
    fire.fell(fire.host.self)
    await fire.run(60)
    g.cut = g.lossy = true
    fire.place(helper.body(), 1)
    await fire.run(20)
    fire.place(helper.body(), 5)
    await fire.run(10)
    g.cut = false
    await fire.run(6)
    expect(drift(fire, g, fire.host.self.id)).toBeLessThanOrEqual(30)
  })

  it('three seconds of silence: the ring stays and the amount goes', async () => {
    const fire = await campfire(1)
    const [g] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), -5)
    await fire.run(10)
    fire.fell(fire.host.self)
    await fire.run(60)
    const id = fire.host.self.id
    expect(g.ring(id)!.amount).toBeDefined()
    g.cut = g.lossy = true
    await fire.run(90)
    expect(g.ring(id)).toMatchObject({ fate: 'waking' })
    expect(g.ring(id)!.amount).toBeUndefined()
    g.cut = false
    await fire.run(6)
    expect(g.ring(id)!.amount).toBeUndefined()
  })

  it.each([
    ['nobody near', -5, 'waking'],
    ['a hand on their shoulder', 1, 'helped'],
  ])("the host's phone goes dark with %s: the amount goes, and is right when it wakes", async (_, near, fate) => {
    const fire = await campfire(1)
    const [g] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), near)
    await fire.run(10)
    fire.fell(fire.host.self)
    await fire.run(40)
    const id = fire.host.self.id
    expect(g.ring(id)!.amount).toBeDefined()
    fire.asleep = true
    await fire.run(300)
    expect(g.view.waiting).toBeDefined()
    expect(g.ring(id)).toMatchObject({ fate })
    expect(g.ring(id)!.amount).toBeUndefined()
    fire.asleep = false
    const heard: string[] = []
    await fire.run(6, () => heard.push(...g.beats()))
    expect(drift(fire, g, id)).toBeLessThanOrEqual(4)
    expect(heard).toEqual([])
  })

  it('two seconds of silence: too long to time a revive, no time at all in half a minute of bleeding', async () => {
    const fire = await campfire(1)
    const [g] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), -5)
    await fire.run(10)
    g.cut = g.lossy = true
    await fire.run(20)
    fire.fell(fire.host.self)
    const id = fire.host.self.id
    await fire.run(30)
    g.cut = false
    await fire.run(6)
    // It never saw the moment, so it assumes the worst: down since it last looked.
    expect(g.ring(id)!.fate).toBe('waking')
    expect(drift(fire, g, id)).toBeLessThanOrEqual(24)
    fire.place(g.body(), 1)
    await fire.run(20)
    expect(g.ring(id)).toMatchObject({ fate: 'helped' })
    g.cut = g.lossy = true
    await fire.run(48)
    g.cut = false
    await fire.run(6)
    expect(g.ring(id)).toMatchObject({ fate: 'helped' })
    expect(g.ring(id)!.amount).toBeUndefined()
  })

  it('a friend who fell while the link was down: seen, not timed', async () => {
    const fire = await campfire(1)
    const [g] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), -5)
    await fire.run(10)
    g.cut = g.lossy = true
    fire.fell(fire.host.self)
    await fire.run(200)
    g.cut = false
    await fire.run(6)
    expect(g.ring(fire.host.self.id)).toMatchObject({ fate: 'waking' })
    expect(g.ring(fire.host.self.id)!.amount).toBeUndefined()
  })

  it('a rejoin mid-fall keeps the meaning and drops the clock', async () => {
    const fire = await campfire(2)
    const [g, other] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), -5)
    fire.place(other.body(), 5)
    await fire.run(10)
    fire.fell(fire.host.self)
    await fire.run(30)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await g.hangUp()
    expect(g.session.phase).toBe('reconnecting')
    const heard = new Set<string>()
    const listen = (): void => g.beats().forEach((k) => heard.add(k))
    await fire.run(90, listen)
    await vi.advanceTimersByTimeAsync(2000)
    await fire.run(10, listen)
    expect(g.session.phase).toBe('playing')
    expect(g.ring(fire.host.self.id)).toMatchObject({ fate: 'waking' })
    expect(g.ring(fire.host.self.id)!.amount).toBeUndefined()
    // Everyone vanished and came back with the link. Nobody died of it.
    expect([...heard]).toEqual([])
  })

  it('play again: the new run starts with nobody on the floor and nobody cheering', async () => {
    const fire = await campfire(2)
    const [a] = fire.guests
    fire.place(a.body(), 0)
    fire.place(fire.host.self, 5)
    await fire.run(10)
    fire.fell(a.body())
    await fire.run(60)
    expect(a.ring(a.body().id)).toBeDefined()
    await fire.again()
    const seen = new Set<string>()
    await fire.run(30, () => [...fire.guests, fire.truth].forEach((p) => p.beats().forEach((k) => seen.add(k))))
    for (const p of [...fire.guests, fire.truth]) expect(p.ui.rings).toEqual([])
    expect([...seen]).toEqual([])
  })
})

/** Four players who cannot stand still, for `ticks`, over a link this slow. */
const restless = async (lag: number, ticks: number, seed: number) => {
  const fire = await campfire(3)
  const dice = mulberry32(seed).next
  const crew = [fire.host.self, ...fire.guests.map((g) => g.body())]
  const pads = [fire.truth.pad, ...fire.guests.map((g) => g.pad)]
  crew.forEach((e, i) => fire.place(e, i * 2 - 3))
  for (const g of fire.guests) g.lag = lag
  await fire.run(15)
  const off: Record<ReviveRing['fate'], number[]> = { helped: [], waking: [], dying: [] }
  let shown = 0
  let agreed = 0
  let blank = 0
  let wrongFor = 0
  let longestWrong = 0
  const heard = { truth: { up: 0, lost: 0, gone: 0 }, guess: { up: 0, lost: 0, gone: 0 } }
  await fire.run(ticks, (t) => {
    let wrong = false
    const downs = crew.filter((e) => e.playerCtl!.downed).length
    if (t % 45 === 0) {
      const v = crew[Math.floor(dice() * crew.length)]
      if (downs < 2 && !v.playerCtl!.downed) fire.fell(v)
    }
    // Off the beat: a turn on every third tick is one the snapshots never cut.
    if (t % 11 === 0)
      crew.forEach((e, i) => {
        // Half the time make for whoever is down; otherwise wander.
        const goal = crew.find((o) => o !== e && o.playerCtl!.downed)
        const a = goal && dice() < 0.5 ? Math.atan2(goal.pos.y - e.pos.y, goal.pos.x - e.pos.x) : dice() * Math.PI * 2
        pads[i].cmd = dice() < 0.25 ? {} : { moveX: Math.cos(a), moveY: Math.sin(a) }
      })
    for (const b of fire.truth.ui.beats) if (b.since === fire.truth.view.tick) heard.truth[b.kind]++
    const g = fire.guests[0]
    for (const b of g.ui.beats) if (b.since === g.view.tick) heard.guess[b.kind]++
    for (const { body, fate } of fire.truth.ui.rings) {
      shown++
      const guess = g.ring(body.id)
      if (guess?.fate !== fate) continue
      agreed++
      const d = drift(fire, g, body.id)
      if (d === undefined) blank++
      else off[fate].push(d)
      wrong ||= d !== undefined && d > 10 + lag
    }
    wrongFor = wrong ? wrongFor + 1 : 0
    longestWrong = Math.max(longestWrong, wrongFor)
  })
  const pct = (xs: number[], q: number): number => [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) * q)] ?? 0
  const sum = (xs: number[]) => ({ n: xs.length, median: +pct(xs, 0.5).toFixed(1), p95: +pct(xs, 0.95).toFixed(1), max: +pct(xs, 1).toFixed(1) })
  return { agreed: agreed / shown, blank: blank / shown, helped: sum(off.helped), waking: sum(off.waking), dying: sum(off.dying), longestWrong, heard }
}

describe('how far the guess strays', () => {
  // Many games, for any one of them can turn on a single unlucky handover.
  it.each([0, 3, 6])('with packets %i ticks late, over 25 minutes of bad decisions', async (lag) => {
    const games: Awaited<ReturnType<typeof restless>>[] = []
    for (let seed = 1; seed <= 25; seed++) games.push(await restless(lag, 1800, seed))
    type Of = (r: (typeof games)[number]) => number
    const typical = (of: Of): number => games.map(of).sort((a, b) => a - b)[12]
    const all = (of: Of): number => games.reduce((n, r) => n + of(r), 0)
    expect(typical((r) => r.agreed)).toBeGreaterThan(0.95 - lag / 30)
    expect(typical((r) => r.blank)).toBeLessThan(0.2)
    for (const fate of ['helped', 'waking', 'dying'] as const) {
      expect(all((r) => r[fate].n), fate).toBeGreaterThan(2500)
      expect(typical((r) => r[fate].median), fate).toBeLessThanOrEqual(2 + lag)
      expect(typical((r) => r[fate].p95), fate).toBeLessThanOrEqual(4 + lag)
    }
    // One helper leaving as another arrives restarts the host's count between two
    // snapshots. The guest may be caught out by that, but not for long.
    expect(typical((r) => r.longestWrong)).toBeLessThanOrEqual(15)
    // It hears the same story: every death, nearly every rescue, most slips.
    const missed = (kind: 'up' | 'gone' | 'lost'): number => all((r) => Math.abs(r.heard.truth[kind] - r.heard.guess[kind])) / all((r) => r.heard.truth[kind])
    expect(missed('gone')).toBe(0)
    expect(missed('up')).toBeLessThan(0.06)
    expect(missed('lost')).toBeLessThan(0.15)
  }, 60_000)

  it('a helper handed over with nobody in reach for a moment: the guest never keeps the old count', async () => {
    const fire = await campfire(2)
    const [g, second] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), 1)
    fire.place(second.body(), -4)
    await fire.run(10)
    fire.fell(fire.host.self)
    const id = fire.host.self.id
    await fire.run(60)
    expect(g.ring(id)!.amount).toBeGreaterThan(0.5)
    // Two strides pass each other: out on one side as the other comes in.
    for (const [out, into] of [[1.2, -1.75], [1.36, -1.55], [1.52, -1.35], [1.68, -1.15]]) {
      fire.place(g.body(), out)
      fire.place(second.body(), into)
      await fire.run(1)
    }
    expect(fire.host.self.playerCtl!.downed!.reviveProgress).toBeLessThan(3)
    await fire.run(12)
    const said = g.ring(id)!
    expect(said.fate).toBe('helped')
    expect(said.amount ?? 0).toBeLessThan(0.3)
    await fire.run(REVIVE_TICKS)
    expect(g.beats()).toEqual(['up'])
  })

  it('a second of silence with the helper still there: the ring keeps filling, and is right', async () => {
    const fire = await campfire(1)
    const [g] = fire.guests
    fire.place(fire.host.self, 0)
    fire.place(g.body(), 1)
    await fire.run(10)
    fire.fell(fire.host.self)
    await fire.run(20)
    const id = fire.host.self.id
    g.cut = g.lossy = true
    await fire.run(30)
    g.cut = false
    await fire.run(6)
    expect(g.ring(id)!.fate).toBe('helped')
    expect(drift(fire, g, id)).toBeLessThanOrEqual(4)
  })
})
