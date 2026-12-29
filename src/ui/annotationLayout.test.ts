import { describe, expect, it } from 'vitest'
import {
  annotationScale,
  cardAnchor,
  clampToViewport,
  deOverlap,
  noteGap,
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

describe('deOverlap — a note hides neither the one it is about nor you', () => {
  type At = { x: number; y: number }
  /** Is anything of a figure there under the note, from its hair to its feet? */
  const hides = (r: Rect, at: At, zoom = 1) => overlaps(r, { x: at.x - 8 * zoom, y: at.y - 24 * zoom, w: 16 * zoom, h: 37 * zoom })
  /** Where the overlay puts a note about somebody before it looks round for the others. */
  const note = (at: At, w = 100, h = 35, zoom = 1): Rect => ({ ...entityLabelAnchor(at.x, at.y, w, h, noteGap(zoom)), w, h })

  it('two about the same body: one right above it, one beyond', () => {
    const body = { x: 100, y: 200 }
    const [first, second] = deOverlap([note(body), note(body)], 4, 2, { about: [body, body] })
    expect(first).toEqual(note(body))
    expect(second.y).toBe(first.y - 4 - 35)
    // No room up there: it goes below, past the feet, and not onto the middle of them.
    const [, low] = deOverlap([note(body), note(body)], 4, 2, { about: [body, body], top: first.y - 10 })
    expect(low.y).toBeGreaterThan(body.y + 13)
  })

  it('goes to the nearer side, and down if both are as near', () => {
    const first = { x: 0, y: 100, w: 50, h: 20 }
    expect(deOverlap([first, { ...first, y: 90 }])[1].y).toBe(76)
    expect(deOverlap([first, { ...first, y: 110 }])[1].y).toBe(124)
    expect(deOverlap([first, { ...first }])[1].y).toBe(124)
  })

  it('never above the picture, where it would only be pushed back', () => {
    const [, second] = deOverlap([{ x: 0, y: 10, w: 50, h: 20 }, { x: 0, y: 5, w: 50, h: 20 }], 4, 2, { top: 6 })
    expect(second.y).toBe(34)
  })

  it('makes way for you, and for a neighbour if it is not far', () => {
    const mine = { x: 100, y: 300 }
    const there = { x: 130, y: 270 } // right behind my note
    expect(hides(note(mine), there)).toBe(true)
    for (const crowd of [{ about: [mine], you: there }, { about: [mine, there] }]) {
      const [moved] = deOverlap([note(mine), note(there)].slice(0, crowd.about.length), 4, 2, crowd)
      expect(hides(moved, mine)).toBe(false)
      expect(hides(moved, there)).toBe(false)
    }
  })

  it('but does not leave its own for a long row of neighbours', () => {
    const mine = { x: 100, y: 600 }
    const row = Array.from({ length: 12 }, (_, i) => ({ x: 100, y: 560 - 40 * i }))
    const below = Array.from({ length: 12 }, (_, i) => ({ x: 100, y: 640 + 40 * i }))
    const [moved] = deOverlap([note(mine)], 4, 2, { about: [mine, ...row, ...below] })
    expect(hides(moved, mine)).toBe(false)
    expect(Math.abs(moved.y - mine.y)).toBeLessThan(140)
  })

  it.each([0.5, 1, 4 / 3, 3])('keeps clear of the whole of them, drawn %s times as large', (zoom) => {
    const body = { x: 900, y: 900 }
    const three = [body, body, body]
    const out = deOverlap(three.map((b) => note(b, 100, 35, zoom)), 4, 2, { about: three, zoom, top: 900 - noteGap(zoom) - 40 })
    expect(out[1].y).toBeGreaterThan(body.y)
    for (const r of out) expect(hides(r, body, zoom)).toBe(false)
  })

  it('a crowd on one spot: every note apart from the others, off its own and off you', () => {
    const about = Array.from({ length: 8 }, (_, i) => ({ x: 400 + i * 9, y: 400 + (i % 3) * 13 }))
    const you = { x: 430, y: 380 }
    const out = deOverlap(about.map((b) => note(b, 120)), 4, 2, { about, you })
    out.forEach((r, i) => {
      expect(hides(r, about[i])).toBe(false)
      expect(hides(r, you)).toBe(false)
      for (let j = i + 1; j < out.length; j++) expect(overlaps(r, out[j])).toBe(false)
    })
  })

  it('leaves a note alone that already stands clear, above its body or hung below', () => {
    for (const body of [{ x: 100, y: 100 }, { x: 100, y: 30 }]) {
      expect(deOverlap([note(body)], 4, 2, { about: [body], top: 6 })).toEqual([note(body)])
    }
  })

  it('and nonsense is no reason to stop drawing', () => {
    const lost = { x: NaN, y: NaN, w: 50, h: 20 }
    expect(deOverlap([lost, lost], 4, 2, { about: [{ x: NaN, y: NaN }], you: { x: NaN, y: 1 } })).toHaveLength(2)
    expect(deOverlap([], 4, 2, { you: { x: 1, y: 1 } })).toEqual([])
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
