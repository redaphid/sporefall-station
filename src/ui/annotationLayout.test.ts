import { describe, expect, it } from 'vitest'
import {
  annotationScale,
  cardAnchor,
  clampToViewport,
  deOverlap,
  entityLabelAnchor,
  overlaps,
  rectInViewport,
  wrapLabel,
  MAX_LABEL_LINES,
  type Rect,
} from './annotationLayout'

describe('annotationScale — viewport-proportional text scaling', () => {
  it('is 1× at phone widths (≤760px) — mobile rendering unchanged', () => {
    expect(annotationScale(760)).toBe(1)
    expect(annotationScale(640)).toBe(1)
    expect(annotationScale(360)).toBe(1)
  })

  it('never shrinks below 1× on degenerate/zero widths', () => {
    expect(annotationScale(0)).toBe(1)
    expect(annotationScale(-100)).toBe(1)
  })

  it('scales up smoothly on desktop widths', () => {
    expect(annotationScale(1140)).toBeCloseTo(1.5, 5)
    expect(annotationScale(1520)).toBe(2)
  })

  it('caps at 2× on very wide viewports', () => {
    expect(annotationScale(1521)).toBe(2)
    expect(annotationScale(3840)).toBe(2)
  })
})

describe('wrapLabel — word-boundary wrapping, bounded lines', () => {
  it('keeps short text on a single line', () => {
    expect(wrapLabel('hello world', 22, 3)).toEqual(['hello world'])
  })

  it('breaks ONLY at word boundaries when words fit', () => {
    const lines = wrapLabel('one two three four', 8, 3)
    expect(lines).toEqual(['one two', 'three', 'four'])
    // No line exceeds the width budget, and no word was split.
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(8)
    expect(lines.join(' ')).toBe('one two three four')
  })

  it('hard-breaks a SINGLE word that is longer than the max (the only mid-word case)', () => {
    const lines = wrapLabel('abcdefghij', 4, 3)
    expect(lines).toEqual(['abcd', 'efgh', 'ij'])
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(4)
  })

  it('bounds the line count and marks truncation with an ellipsis', () => {
    const lines = wrapLabel('alpha bravo charlie delta echo foxtrot golf', 6, 3)
    expect(lines.length).toBeLessThanOrEqual(3)
    expect(lines[lines.length - 1].endsWith('…')).toBe(true)
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(6)
  })

  it('never returns zero lines (stable render), even for empty text', () => {
    expect(wrapLabel('', 10, 3)).toEqual([''])
    expect(wrapLabel('   ', 10, 3)).toEqual([''])
  })

  it('respects the default MAX_LABEL_LINES ceiling', () => {
    const long = 'word '.repeat(50)
    expect(wrapLabel(long).length).toBeLessThanOrEqual(MAX_LABEL_LINES)
  })
})

describe('clampToViewport — the whole box stays on-screen', () => {
  it('pushes a box off the top-left back inside the inset', () => {
    const r: Rect = { x: -30, y: -20, w: 60, h: 24 }
    const p = clampToViewport(r, 400, 300, 6)
    expect(p.x).toBe(6)
    expect(p.y).toBe(6)
    expect(rectInViewport({ ...r, x: p.x, y: p.y }, 400, 300)).toBe(true)
  })

  it('pushes a box off the bottom-right back inside the inset', () => {
    const r: Rect = { x: 390, y: 290, w: 60, h: 24 }
    const p = clampToViewport(r, 400, 300, 6)
    expect(p.x + r.w).toBeLessThanOrEqual(400 - 6)
    expect(p.y + r.h).toBeLessThanOrEqual(300 - 6)
    expect(rectInViewport({ ...r, x: p.x, y: p.y }, 400, 300)).toBe(true)
  })

  it('leaves an already-inside box untouched', () => {
    const r: Rect = { x: 100, y: 80, w: 40, h: 20 }
    expect(clampToViewport(r, 400, 300)).toEqual({ x: 100, y: 80 })
  })
})

describe('entityLabelAnchor — offset OFF the sprite (never covers it)', () => {
  it('places the label above the sprite by default', () => {
    const w = 40
    const h = 20
    const a = entityLabelAnchor(100, 100, w, h, 20)
    // The label's bottom edge sits strictly above the sprite point.
    expect(a.y + h).toBeLessThanOrEqual(100)
    // Horizontally centred on the sprite.
    expect(a.x + w / 2).toBe(100)
    // The sprite point is NOT inside the label rect.
    expect(overlaps({ x: a.x, y: a.y, w, h }, { x: 100, y: 100, w: 0, h: 0 })).toBe(false)
  })

  it('flips BELOW the sprite when placing above would clip the top', () => {
    const a = entityLabelAnchor(100, 8, 40, 20, 20, 6)
    expect(a.y).toBeGreaterThan(8) // below the sprite, not off the top edge
  })
})

describe('overlaps / deOverlap — de-crowding stacked labels', () => {
  it('detects a real overlap and ignores a bare touch', () => {
    expect(overlaps({ x: 0, y: 0, w: 50, h: 20 }, { x: 10, y: 5, w: 50, h: 20 })).toBe(true)
    expect(overlaps({ x: 0, y: 0, w: 50, h: 20 }, { x: 50, y: 0, w: 50, h: 20 })).toBe(false)
  })

  it('separates two labels dropped on the exact same point', () => {
    const out = deOverlap([
      { x: 0, y: 0, w: 50, h: 20 },
      { x: 0, y: 0, w: 50, h: 20 },
    ])
    expect(out[0]).toEqual({ x: 0, y: 0, w: 50, h: 20 })
    expect(out[1].y).toBeGreaterThanOrEqual(out[0].y + out[0].h)
    expect(overlaps(out[0], out[1])).toBe(false)
  })

  it('leaves no pair overlapping across a crowded cluster', () => {
    const cluster: Rect[] = Array.from({ length: 5 }, (_, i) => ({ x: i * 3, y: i * 2, w: 60, h: 22 }))
    const out = deOverlap(cluster)
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) expect(overlaps(out[i], out[j])).toBe(false)
  })
})

describe('deOverlap — a note never lands on the one it is about', () => {
  const covers = (r: Rect, at: { x: number; y: number }) => at.x >= r.x && at.x <= r.x + r.w && at.y >= r.y && at.y <= r.y + r.h

  it('passes below the body when the place above it is taken', () => {
    const body = { x: 100, y: 100 }
    const above = { x: 50, y: 45, w: 100, h: 35 } // where its own note wants to be, too
    const [first, second] = deOverlap([above, { ...above }], 4, 2, [undefined, body])
    expect(first).toEqual(above)
    expect(covers(second, body)).toBe(false)
    expect(second.y).toBeGreaterThan(body.y)
    // Only the one it is about counts: without a body it goes right under the first.
    expect(deOverlap([above, { ...above }])[1].y).toBe(84)
  })

  it('and past whatever lies below as well', () => {
    const body = { x: 100, y: 100 }
    const notes = [
      { x: 50, y: 45, w: 100, h: 35 },
      { x: 60, y: 120, w: 100, h: 35 },
      { x: 50, y: 45, w: 100, h: 35 },
    ]
    const out = deOverlap(notes, 4, 2, [undefined, undefined, body])
    expect(covers(out[2], body)).toBe(false)
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) expect(overlaps(out[i], out[j])).toBe(false)
  })

  it('a crowd on one spot: every note apart from the others, and off its own', () => {
    const bodies = Array.from({ length: 8 }, (_, i) => ({ x: 200 + i * 9, y: 200 + (i % 3) * 13 }))
    const notes = bodies.map(({ x, y }) => ({ x: x - 60, y: y - 55, w: 120, h: 35 }))
    const out = deOverlap(notes, 4, 2, bodies)
    out.forEach((r, i) => {
      expect(covers(r, bodies[i])).toBe(false)
      for (let j = i + 1; j < out.length; j++) expect(overlaps(r, out[j])).toBe(false)
    })
  })

  it('leaves a note alone that already stands clear of its body', () => {
    const { x, y } = entityLabelAnchor(100, 100, 80, 30)
    expect(deOverlap([{ x, y, w: 80, h: 30 }], 4, 2, [{ x: 100, y: 100 }])).toEqual([{ x, y, w: 80, h: 30 }])
    const low = entityLabelAnchor(100, 30, 80, 30) // no room above: hung below
    expect(deOverlap([{ ...low, w: 80, h: 30 }], 4, 2, [{ x: 100, y: 30 }])).toEqual([{ ...low, w: 80, h: 30 }])
  })
})

describe('cardAnchor — inspect card beside its entity, always fully on-screen', () => {
  const VW = 1280
  const VH = 720

  it('prefers the right side, vertically centred on the sprite', () => {
    const a = cardAnchor(400, 300, 240, 160, VW, VH)
    expect(a.x).toBe(400 + 18)
    expect(a.y).toBe(300 - 80)
  })

  it('flips to the left when the right edge would clip', () => {
    const a = cardAnchor(VW - 100, 300, 240, 160, VW, VH)
    expect(a.x).toBe(VW - 100 - 18 - 240)
    expect(rectInViewport({ ...a, w: 240, h: 160 }, VW, VH)).toBe(true)
  })

  it('clamps fully on-screen for an entity at every screen corner', () => {
    for (const [sx, sy] of [
      [0, 0],
      [VW, 0],
      [0, VH],
      [VW, VH],
    ]) {
      const a = cardAnchor(sx, sy, 240, 160, VW, VH)
      expect(rectInViewport({ ...a, w: 240, h: 160 }, VW, VH, 5.9)).toBe(true)
    }
  })

  // The objective pill on a phone on its side, where it used to lie across the
  // name of whatever stood near the top.
  const PHONE = [740, 360] as const
  const pill = { left: 200, top: 36, right: 540, bottom: 60 }
  const clear = (a: { x: number; y: number }, w: number, h: number, box = pill): boolean =>
    !overlaps({ ...a, w, h }, { x: box.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top })

  it('slides out from under the objective, and stays beside its sprite', () => {
    for (let sy = -20; sy <= 380; sy += 7)
      for (let sx = 0; sx <= 740; sx += 37) {
        const [w, h] = [200, 130]
        const free = cardAnchor(sx, sy, w, h, ...PHONE)
        const a = cardAnchor(sx, sy, w, h, ...PHONE, [pill])
        expect(clear(a, w, h), `${sx},${sy}`).toBe(true)
        expect(a.x).toBe(free.x)
        expect(rectInViewport({ ...a, w, h }, ...PHONE, 6)).toBe(true)
        if (clear(free, w, h)) expect(a).toEqual(free)
      }
  })

  it('takes the shorter way: over a box low down, under one high up', () => {
    const low = { left: 200, top: 280, right: 540, bottom: 300 }
    expect(cardAnchor(300, 270, 200, 60, ...PHONE, [low]).y).toBe(280 - 6 - 60)
    expect(cardAnchor(300, 40, 200, 60, ...PHONE, [pill]).y).toBe(60 + 6)
    const middle = { left: 200, top: 150, right: 540, bottom: 170 }
    expect(cardAnchor(300, 140, 200, 60, ...PHONE, [middle]).y).toBe(150 - 6 - 60)
    expect(cardAnchor(300, 180, 200, 60, ...PHONE, [middle]).y).toBe(170 + 6)
  })

  it('does not dodge one box into another', () => {
    const second = { left: 200, top: 70, right: 540, bottom: 110 }
    expect(cardAnchor(300, 40, 200, 60, ...PHONE, [pill, second]).y).toBe(110 + 6)
  })

  it('ADVERSARIAL: a card too tall to clear everything clears what it can, and never leaves the screen', () => {
    const tall = cardAnchor(300, 100, 200, 340, ...PHONE, [pill])
    expect(rectInViewport({ ...tall, w: 200, h: 340 }, ...PHONE, 6)).toBe(true)
    const sticks = { left: 200, top: 200, right: 540, bottom: 360 }
    const wedged = cardAnchor(300, 60, 200, 200, ...PHONE, [pill, sticks])
    expect(rectInViewport({ ...wedged, w: 200, h: 200 }, ...PHONE, 6)).toBe(true)
    expect(cardAnchor(300, 100, 200, 130, ...PHONE, [])).toEqual(cardAnchor(300, 100, 200, 130, ...PHONE))
  })

  it('stays on-screen across zoomed projections (anchor far off-screen)', () => {
    const a = cardAnchor(-500, 4000, 240, 160, VW, VH)
    expect(rectInViewport({ ...a, w: 240, h: 160 }, VW, VH)).toBe(true)
  })

  it('a card wider than the viewport degrades to the pinned inset, never NaN', () => {
    const a = cardAnchor(100, 100, VW * 2, VH * 2, VW, VH)
    expect(Number.isFinite(a.x)).toBe(true)
    expect(Number.isFinite(a.y)).toBe(true)
    expect(a.x).toBe(6)
    expect(a.y).toBe(6)
  })
})
