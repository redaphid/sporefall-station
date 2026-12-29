// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { SequenceModel } from './sequenceModel'
import { createSequenceStrip } from './sequenceStrip'
import { swapDone } from './swapWords'

swapDone() // somebody who has done it before; the first time is in swapWords.test.ts

const model = (over: Partial<SequenceModel> = {}): SequenceModel => ({
  weaponName: 'Pistol',
  slots: 4,
  castsPerTrigger: 1,
  rechargeLeft: 0,
  rechargeTotal: 20,
  entries: ['frost', 'overload', 'shock', 'incendiary', 'pierce'].map((id, i) => ({
    listIndex: i,
    id,
    name: id,
    icon: id[0],
    color: '#88ccff',
    stacks: 1,
    payload: id === 'frost' || id === 'shock' || id === 'incendiary',
    live: i < 4,
    next: i === 1 || i === 2,
  })),
  ...over,
})

describe('sequence strip DOM', () => {
  it('is hidden with no model and shows one chip per mod otherwise', () => {
    const s = createSequenceStrip(() => {})
    s.update(null)
    expect(s.el.style.display).toBe('none')
    s.update(model())
    expect(s.el.querySelectorAll('button[data-i]')).toHaveLength(5)
    expect(s.el.textContent).toContain('next:')
  })

  it('let go of, a chip looks let go of at once', () => {
    const s = createSequenceStrip(() => {})
    s.update(model())
    const chip = () => s.el.querySelector<HTMLElement>('button[data-i="3"]')!
    const before = chip().outerHTML
    chip().click()
    expect([s.picked(), chip().outerHTML === before]).toEqual([3, false])
    s.drop()
    expect([s.picked(), chip().outerHTML === before]).toEqual([undefined, true])
  })

  it('tap one chip then another requests exactly that swap; tapping the same chip twice cancels', () => {
    const got: [number, number][] = []
    const s = createSequenceStrip((a, b) => got.push([a, b]))
    s.update(model())
    const click = (i: number) => s.el.querySelector<HTMLElement>(`button[data-i="${i}"]`)!.click()
    click(1)
    click(1)
    click(0)
    click(4)
    expect(got).toEqual([[0, 4]])
  })

  it('a chip in the hand is that chip: gone with it, and not with its place on the strip', () => {
    const s = createSequenceStrip(() => {})
    const m = model()
    s.update(m)
    s.el.querySelector<HTMLElement>('button[data-i="1"]')!.click()
    // The live ones stand first, so what comes up moves about.
    s.update(model({ entries: [...m.entries].reverse() }))
    expect(s.picked()).toBe(1)
    // Somebody else has swapped two of them, or a card has pushed in.
    s.update(model({ entries: m.entries.map((e) => (e.listIndex === 1 ? { ...e, id: 'rapid' } : e)) }))
    expect(s.picked()).toBeUndefined()
    s.update(m)
    expect(s.picked()).toBeUndefined()
  })

  it('shows a recharge bar while the weapon recharges', () => {
    const s = createSequenceStrip(() => {})
    s.update(model({ rechargeLeft: 10 }))
    expect(s.el.querySelector('[data-role=mod-recharge]')).not.toBeNull()
    s.update(model())
    expect(s.el.querySelector('[data-role=mod-recharge]')).toBeNull()
  })
})
