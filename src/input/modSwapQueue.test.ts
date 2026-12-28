import { describe, expect, it } from 'vitest'
import { packModSwap } from '../game/systems/modSequence'
import { emptyInput, type InputCmd } from '../game/types'
import { createModSwapQueue, createSwapQueues, previewSwaps, withCoopSwaps, withModSwaps } from './modSwapQueue'

describe('mod swap queue', () => {
  it('hands out one swap per sampled command, oldest first, then leaves commands untouched', () => {
    const q = createModSwapQueue()
    q.push(0, 2)
    q.push(1, 3)
    const src = withModSwaps({ sample: () => emptyInput() }, q)
    expect(src.sample().modSwap).toBe(packModSwap(0, 2))
    expect(src.sample().modSwap).toBe(packModSwap(1, 3))
    expect('modSwap' in src.sample()).toBe(false)
  })

  it('rejects nonsense requests and bounds the backlog', () => {
    const q = createModSwapQueue()
    for (const [a, b] of [[1, 1], [-1, 2], [0, 300], [0.5, 1]]) q.push(a, b)
    expect(q.pending()).toHaveLength(0)
    for (let i = 0; i < 40; i++) q.push(0, 1)
    expect(q.pending()).toHaveLength(16)
  })

  it('previewSwaps applies swaps in order and skips out-of-range ones', () => {
    expect(previewSwaps(['a', 'b', 'c'], [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 0, b: 9 }])).toEqual(['b', 'c', 'a'])
  })
})

describe('a queue for each of them', () => {
  const pads = (slots: number[], pauses: number[] = []) => {
    const cmds = new Map(slots.map((s): [number, InputCmd] => [s, { ...emptyInput(), seq: s, moveX: s, aimX: 0, aimY: -1 }]))
    return { sample: () => ({ inputs: new Map(cmds), pauses, joins: [7] }), cmds }
  }

  it('everybody gets one of their own per command, on top of what they were doing, and nobody gets the first player\'s', () => {
    const queues = createSwapQueues()
    queues.own.push(5, 6)
    queues.of(1).push(0, 1)
    queues.of(1).push(1, 2)
    queues.of(3).push(2, 0)
    const { sample, cmds } = pads([0, 1, 2, 3])
    const src = withCoopSwaps({ sample }, queues)
    const first = src.sample()
    expect([...first.inputs].map(([slot, c]) => [slot, c.modSwap])).toEqual([[0, undefined], [1, packModSwap(0, 1)], [2, undefined], [3, packModSwap(2, 0)]])
    expect(first.inputs.get(3)).toEqual({ ...cmds.get(3), modSwap: packModSwap(2, 0) })
    expect(first.joins).toEqual([7])
    expect(cmds.get(1)).not.toHaveProperty('modSwap') // theirs, and not ours to write in
    expect(src.sample().inputs.get(1)!.modSwap).toBe(packModSwap(1, 2))
    expect([...src.sample().inputs.values()].some((c) => 'modSwap' in c)).toBe(false)
    expect(queues.own.pending()).toHaveLength(1)
  })

  it.each([[() => false, []], [() => true, [1]], [() => false, [0]]] as [() => boolean, number[]][])('nothing is handed to a command that will be dropped (%#)', (live, pauses) => {
    const queues = createSwapQueues()
    queues.of(1).push(0, 1)
    const src = withCoopSwaps(pads([0, 1], pauses), queues, live)
    for (let i = 0; i < 5; i++) expect(src.sample().inputs.get(1)).not.toHaveProperty('modSwap')
    expect(queues.of(1).pending()).toHaveLength(1)
  })

  it('one whose controller is dark gets a command that asks for nothing else', () => {
    const queues = createSwapQueues()
    queues.of(2).push(0, 1)
    const cmd = withCoopSwaps(pads([0]), queues).sample().inputs.get(2)!
    expect(cmd).toEqual({ ...emptyInput(), aimX: 0, modSwap: packModSwap(0, 1) })
  })

  it('the first player\'s is the one the keys and the glass use, whatever their number', () => {
    const own = createModSwapQueue()
    const queues = createSwapQueues(own, 2)
    expect(queues.of(2)).toBe(own)
    expect(queues.own).toBe(own)
    expect(queues.of(0)).not.toBe(own)
    expect(queues.of(0)).toBe(queues.of(0))
    for (const s of [0, 2]) queues.of(s).push(1, 2)
    queues.clear()
    expect([own.pending(), queues.of(0).pending()]).toEqual([[], []])
  })
})
