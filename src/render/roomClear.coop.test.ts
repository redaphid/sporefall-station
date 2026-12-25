// The same night on two phones. Alice hosts and Bob joined over the radio: his
// phone holds no AI, no cooldowns and nobody's weapon but his own, and hears of
// everything some ticks late. A real NetHostSession and NetClientSession, and
// each phone's own EntityViews.

import { describe, expect, it } from 'vitest'
import { createEventLog } from '../app/eventLog'
import { NetClientSession } from '../app/netClient'
import { NetHostSession } from '../app/netHost'
import type { RenderView } from '../app/session'
import { flush, LoopbackHub } from '../debug/loopback'
import type { Entity } from '../game/entity'
import { isSolidTile, type Level } from '../game/levelgen/level'
import { spawnNpc } from '../game/populate'
import { emptyInput, type InputCmd } from '../game/types'
import type { Transport } from '../net/types'
import { fakeArt, fakeWeapons } from './animTestkit'
import { HOLSTER_TICKS } from './holster'
import { CALM_TICKS, GUEST_TRUST_TICKS, type ClearMemory } from './roomClear'
import { EntityViews } from './sprites'
import { facingSector, RING } from './weaponPose'

const ART = fakeArt({}, {}, {}, fakeWeapons(), 48)
const LONG = CALM_TICKS + HOLSTER_TICKS + 30
const STILL: Partial<InputCmd> = { aimX: 0, aimY: 0 }
const EAST: Partial<InputCmd> = { moveX: 1, aimX: 1, aimY: 0 }
const WEST: Partial<InputCmd> = { moveX: -1, aimX: -1, aimY: 0 }

/** A radio with a delay: what is said on tick t is heard `lag` ticks later. */
const slowRadio = (inner: Transport, lag: number): { transport: Transport; tick: () => void } => {
  let now = 0
  const due: { at: number; run: () => void }[] = []
  const later = (run: () => void): void => void (lag > 0 ? due.push({ at: now + lag, run }) : run())
  return {
    transport: {
      ...inner,
      sendPacket: async (peer, bytes) => later(() => void inner.sendPacket(peer, bytes)),
      on: (h) => inner.on((ev) => (ev.type === 'data' ? later(() => h(ev)) : h(ev))),
    },
    tick: () => {
      now++
      while (due.length > 0 && due[0].at <= now) due.shift()!.run()
    },
  }
}

interface Seen {
  drawn: string
  away: boolean
  gun: boolean
}

/** One phone's entity layer, fed the way main.ts feeds it. */
class Phone {
  private readonly views = new EntityViews(ART, { roomClear: true })
  private readonly log = createEventLog()
  constructor(private level: Level) {
    this.views.setLevel(level)
  }
  move(level: Level): void {
    this.level = level
    this.views.setLevel(this.level)
  }
  draw(view: RenderView, host: boolean): void {
    if (host) this.log.afterTick(view.tick, view.events)
    else this.log.frame(view.tick, view.events)
    this.views.update(view.entities, 0.5, view.tick, view.floor, this.log.entries)
  }
  sees(id: number): Seen {
    const v = (
      this.views as unknown as {
        views: Map<number, { sprite: { texture: { label?: string }; scale: { x: number } }; weapon?: unknown; clear: ClearMemory }>
      }
    ).views.get(id)!
    const dir = v.sprite.texture.label!.split('.')[1] as Parameters<typeof facingSector>[0]
    return { drawn: RING[facingSector(dir, v.sprite.scale.x < 0)], away: v.clear.away, gun: v.weapon !== undefined }
  }
}

/** Ground both can run on: a row with `run` clear tiles either side. */
const openGround = (level: Level, run: number): { x: number; y: number } => {
  for (let y = 3; y < level.h - 3; y++) {
    for (let x = run + 1; x < level.w - run - 1; x++) {
      let clear = true
      for (let dy = -1; dy <= 1 && clear; dy++) for (let dx = -run; dx <= run && clear; dx++) clear = !isSolidTile(level, x + dx, y + dy)
      if (clear) return { x: x + 0.5, y: y + 0.5 }
    }
  }
  throw new Error('no open ground')
}

const night = async (lag: number) => {
  const hub = new LoopbackHub()
  const says = { alice: STILL, bob: STILL }
  const stick = (who: 'alice' | 'bob') => ({ sample: () => ({ ...emptyInput(), ...says[who] }) })
  const host = new NetHostSession(4242, 'Alice', stick('alice'), hub.hostTransport)
  const link = hub.addCentral()
  const radio = slowRadio(link.transport, lag)
  const guest = new NetClientSession('Bob', stick('bob'), radio.transport)
  const beat = async (n: number): Promise<void> => {
    for (let i = 0; i < n; i++) {
      radio.tick()
      await flush(3)
    }
  }
  await host.start()
  await guest.start()
  link.connect()
  await beat(lag * 3 + 3)
  host.beginGame()
  await beat(lag * 3 + 3)
  expect(guest.phase).toBe('playing')
  const w = host.world
  // Everybody else goes home, furniture and all: two people and a floor.
  w.entities.splice(0, w.entities.length, ...w.entities.filter((e) => e.playerCtl))
  const [alice, bob] = w.entities as [Entity, Entity]
  const at = openGround(w.level, 9)
  alice.pos = { x: at.x - 2, y: at.y - 0.5 }
  bob.pos = { x: at.x + 2, y: at.y + 0.5 }
  for (const p of [alice, bob]) p.health!.hp = p.health!.max = 1e9
  const phones = { alice: new Phone(w.level), bob: new Phone(w.level) }
  const step = async (n: number, each?: () => void): Promise<void> => {
    for (let i = 0; i < n; i++) {
      host.tick()
      guest.tick()
      // The frame right after the tick, and one more after the packets of the
      // moment are in: a 60 Hz screen over a 30 Hz sim.
      phones.alice.draw(host.renderView(), true)
      phones.bob.draw(guest.renderView(), false)
      await beat(1)
      phones.bob.draw(guest.renderView(), false)
      each?.()
    }
  }
  return {
    w, alice, bob, host, guest, phones, says, step,
    put: (kind: string, dx: number, dy: number): Entity => {
      const e = spawnNpc(w, kind, at.x + dx, at.y + dy)
      e.speed = 0
      e.health!.hp = e.health!.max = 1e6
      e.ai!.thinkAt = Infinity
      return e
    },
  }
}

const passed = (drawn: string[]): string[] => drawn.filter((d, i) => i === 0 || d !== drawn[i - 1])

for (const lag of [0, 4]) {
  describe(`over a radio ${lag} ticks slow`, () => {
    it('the lock goes quiet: both guns go to the hip, on both phones', async () => {
      const { alice, bob, phones, step } = await night(lag)
      await step(20)
      expect(phones.alice.sees(bob.id)).toMatchObject({ away: false, gun: true })
      expect(phones.bob.sees(bob.id)).toMatchObject({ away: false, gun: true })
      await step(LONG)
      for (const who of [alice, bob]) {
        expect(phones.alice.sees(who.id)).toMatchObject({ away: true, gun: false })
        expect(phones.bob.sees(who.id)).toMatchObject({ away: true, gun: false })
      }
    })

    it('Bob runs east and turns back: he comes round past the camera, on his phone and on hers', async () => {
      const { bob, phones, says, step } = await night(lag)
      await step(LONG)
      says.bob = EAST
      await step(25)
      expect(phones.bob.sees(bob.id)).toMatchObject({ drawn: 'e', away: true })
      const his: string[] = []
      const hers: string[] = []
      says.bob = WEST
      await step(25, () => {
        his.push(phones.bob.sees(bob.id).drawn)
        hers.push(phones.alice.sees(bob.id).drawn)
      })
      expect(passed(['e', ...his])).toEqual(['e', 'se', 's', 'sw', 'w'])
      expect(passed(['e', ...hers])).toEqual(['e', 'se', 's', 'sw', 'w'])
      // His own turn does not wait for the radio.
      expect(his.slice(0, 7)).toEqual(['se', 'se', 's', 's', 'sw', 'sw', 'w'])
      expect(phones.bob.sees(bob.id).away).toBe(true)
    })

    it('he sees Alice turn the same way, and stop with her gun still away', async () => {
      const { alice, phones, says, step } = await night(lag)
      await step(LONG)
      says.alice = EAST
      await step(25)
      const drawn: string[] = []
      says.alice = WEST
      await step(20, () => drawn.push(phones.bob.sees(alice.id).drawn))
      says.alice = STILL
      await step(30, () => drawn.push(phones.bob.sees(alice.id).drawn))
      expect(passed(['e', ...drawn])).toEqual(['e', 'se', 's', 'sw', 'w'])
      expect(phones.bob.sees(alice.id).away).toBe(true)
    })

    it('a mutant in the open: guns out on both phones, and the bodies snap again', async () => {
      const { bob, phones, says, put, step } = await night(lag)
      await step(LONG)
      put('mutant', 8, 0).ai!.dormant = true
      await step(lag + 5)
      expect(phones.alice.sees(bob.id)).toMatchObject({ away: false, gun: true })
      expect(phones.bob.sees(bob.id)).toMatchObject({ away: false, gun: true })
      says.bob = WEST
      await step(10)
      const his: string[] = []
      says.bob = EAST
      await step(10, () => his.push(phones.bob.sees(bob.id).drawn))
      expect(passed(['w', ...his])).toEqual(['w', 'e'])
    })

    it('a warden: nobody draws on one minding his business, everybody when he comes for them', async () => {
      const { w, alice, bob, phones, put, step } = await night(lag)
      const warden = put('warden', 8, 0)
      await step(LONG)
      for (const who of [alice, bob]) expect(phones.bob.sees(who.id).away).toBe(true)
      // Bob does something he should not have. The warden's own brain takes it
      // from there; all Bob's phone gets is the sim's word for it.
      bob.playerCtl!.misdeedUntilTick = 1e9
      warden.ai!.thinkAt = 0
      let hers = -1
      let his = -1
      await step(60, () => {
        if (hers < 0 && !phones.alice.sees(bob.id).away) hers = w.tick
        if (his < 0 && !phones.bob.sees(bob.id).away) his = w.tick
      })
      expect(warden.ai!.targetId).toBe(bob.id)
      expect(hers).toBeGreaterThan(0)
      expect(his - hers).toBeGreaterThanOrEqual(0)
      expect(his - hers).toBeLessThanOrEqual(lag + 3)
      expect(phones.bob.sees(alice.id).away).toBe(false)
    })

    it('Alice backs off with her aim held, no shot: hers is up at once, and Bob sees her square to it', async () => {
      const { alice, phones, says, step } = await night(lag)
      await step(LONG)
      says.alice = { moveX: 1, aimX: -1, aimY: 0 }
      await step(1)
      expect(phones.alice.sees(alice.id)).toMatchObject({ drawn: 'w', away: false })
      await step(lag + GUEST_TRUST_TICKS + 6)
      expect(phones.bob.sees(alice.id)).toMatchObject({ drawn: 'w', away: false })
    })

    it('she starts a new run: ids and ticks begin again, and so does the clock, on both phones', async () => {
      const { host, phones, guest, step } = await night(lag)
      await step(LONG)
      host.restart(99)
      phones.alice.move(host.world.level)
      const news = { heard: false } // until the news arrives Bob is still in the old one
      guest.onLevelChange = (level) => {
        news.heard = true
        phones.bob.move(level)
      }
      for (let i = 0; i < CALM_TICKS - 10; i++) {
        await step(1)
        for (const p of host.world.entities.filter((e) => e.playerCtl)) expect(phones.alice.sees(p.id).away).toBe(false)
        const me = guest.peekView().self
        if (i > 3 * lag + 6) expect(news.heard && me).toBeTruthy()
        if (news.heard && me) expect(phones.bob.sees(me.id).away).toBe(false)
      }
    })

    it('Bob fires: his gun is in his hand as soon as his phone hears the shot, hers on the tick', async () => {
      const { bob, phones, says, step } = await night(lag)
      await step(LONG)
      says.bob = { ...STILL, aimX: 1, attack: true }
      let bobSaw = -1
      let aliceSaw = -1
      let i = 0
      await step(3 * lag + 12, () => {
        if (bobSaw < 0 && !phones.bob.sees(bob.id).away) bobSaw = i
        if (aliceSaw < 0 && !phones.alice.sees(bob.id).away) aliceSaw = i
        i++
      })
      expect(aliceSaw).toBeGreaterThanOrEqual(0)
      expect(bobSaw).toBeGreaterThanOrEqual(0)
      expect(bobSaw).toBeLessThanOrEqual(2 * lag + 6)
    })
  })
}
