// @vitest-environment happy-dom
// The line the player reads while the art loads. It ships in index.html so it is
// on screen before any script has arrived; this drives that exact markup.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { bootProgress } from './bootProgress'

const HTML = readFileSync(join(process.cwd(), 'index.html'), 'utf8')
const line = () => document.querySelector<HTMLElement>('[data-role="boot-progress"]')
const text = () => line()?.querySelector('[data-part="text"]')?.textContent
const bar = () => line()?.querySelector<HTMLElement>('[data-part="bar"]')?.style.width

beforeEach(() => {
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(HTML)![1].replace(/<script[\s\S]*?<\/script>/g, '')
})

describe('boot progress line', () => {
  it('is readable in the page itself, before any script runs', () => {
    expect(text()).toBe('Loading…')
    expect(line()!.closest('#ui'), 'inside the rotating stage').not.toBeNull()
  })

  it('never takes a tap, and lies under everything mounted after it', () => {
    expect(line()!.style.pointerEvents).toBe('none')
    expect(line()!.style.zIndex).toBe('')
    expect(document.getElementById('ui')!.firstElementChild).toBe(line())
  })

  it('counts files loaded of the total and fills the bar', () => {
    const p = bootProgress(document)
    p.files(0, 1033)
    expect(text()).toBe('Loading 0 of 1033')
    expect(bar()).toBe('0%')
    p.files(412, 1033)
    expect(text()).toBe('Loading 412 of 1033')
    expect(parseFloat(bar()!)).toBeCloseTo((412 / 1033) * 100)
    p.files(1033, 1033)
    expect(bar()).toBe('100%')
  })

  it('zero files stays a plain line, never "0 of 0" or NaN', () => {
    bootProgress(document).files(0, 0)
    expect(text()).toBe('Loading…')
    expect(bar()).toBe('0%')
  })

  it('done removes it for good: a later report (a theme change) cannot bring it back', () => {
    const p = bootProgress(document)
    p.files(1, 2)
    p.done()
    expect(line()).toBeNull()
    p.files(1, 1033)
    p.say('Loading the latest build…')
    p.done()
    expect(line()).toBeNull()
    expect(p.showing).toBe(false)
  })

  it('says a plain status, and a count after it wins again', () => {
    const p = bootProgress(document)
    p.say('Loading the latest build…')
    expect(text()).toBe('Loading the latest build…')
    expect(p.showing).toBe(true)
    p.files(3, 9)
    expect(text()).toBe('Loading 3 of 9')
  })

  it('a page without the line (an old cached shell) boots all the same', () => {
    line()!.remove()
    const p = bootProgress(document)
    p.files(1, 2)
    p.say('x')
    p.done()
    expect(p.showing).toBe(false)
    expect(line()).toBeNull()
  })
})
