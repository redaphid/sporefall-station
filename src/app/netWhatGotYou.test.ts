// The same inquest, held at the far end of a radio. The host saw it all; the
// guest has the screen that has to say it, and only what came over the air.

import { describe, expect, it } from 'vitest'
import { spawnNpc } from '../game/populate'
import type { Entity } from '../game/entity'
import { createFallReader, type Culprit } from '../ui/whatGotYou'
import { coopRig, type CoopRigOptions, type PlayOptions } from './earshotTestkit'

/** A guest beaten down by a brute and a robot, on fire for some of it. What each
 * screen makes of it. */
const beating = async (o: CoopRigOptions = {}, how: Partial<PlayOptions> = {}) => {
  const rig = await coopRig(o)
  const w = rig.hostSession.world
  const guest = w.entities.find((e) => e.playerCtl?.playerId === 1)!
  let guestFall: readonly Culprit[] | undefined
  let hostFall: readonly Culprit[] | undefined
  const guestReads = createFallReader()
  const hostReads = createFallReader()
  rig.guest.readers.push((v) => (guestFall = guestReads(v)))
  rig.host.readers.push((v) => (hostFall = hostReads(v)))
  await rig.play({ frames: 30, ...how }) // the guest finds their feet
  guest.health!.iframes = 0
  const mutants: Entity[] = ['brute', 'robot'].map((a, i) => spawnNpc(w, a, guest.pos.x + (i ? 0.9 : -0.9), guest.pos.y))
  for (const t of mutants) Object.assign(t.ai!, { mode: 'aggro', targetId: guest.id })
  guest.fx = { burning: { until: w.tick + 90 } }
  const truth: Record<string, number> = {}
  let counted = -1
  for (let i = 0; i < 90 && !guest.playerCtl!.downed; i++) {
    await rig.play({
      frames: 60,
      ...how,
      before: () => {
        if (w.tick === counted) return
        counted = w.tick
        for (const e of w.events) if (e.type === 'hit' && e.targetId === guest.id && e.by) truth[e.by] = (truth[e.by] ?? 0) + (e.took ?? e.amount)
      },
    })
  }
  await rig.play({ frames: 60, ...how })
  return { rig, guest, truth, guestFall, hostFall }
}
const tally = (fall: readonly Culprit[] | undefined): Record<string, number> => Object.fromEntries((fall ?? []).map((c) => [c.by, c.hp]))

describe('a guest goes down', () => {
  it.each<[string, CoopRigOptions, Partial<PlayOptions>]>([
    ['on a good line', {}, {}],
    ['on a slow phone', {}, { guestDraws: (i) => i % 7 === 0 }],
    ['down a long wire', {}, { lag: () => 14 }],
  ])('%s: their screen names the same dealers for the same hp', async (_, o, how) => {
    const { guest, truth, guestFall, hostFall } = await beating(o, how)
    expect(guest.playerCtl!.downed).toBeDefined()
    expect(Object.keys(truth).sort()).toEqual(expect.arrayContaining(['burning', 'robot']))
    expect(tally(guestFall)).toEqual(truth)
    expect(Object.values(truth).reduce((a, b) => a + b, 0)).toBe(guest.health!.max)
    // Nobody hit the host.
    expect(hostFall).toBeUndefined()
  })
})
