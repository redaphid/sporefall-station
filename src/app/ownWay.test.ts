// The game leaves the page for its menu and for a new build. Whoever is mid-roll just then
// did not ask to leave, and must not be asked whether they meant it.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { goesForGood, goesOwnWay, goOwnWay } from './ownWay'

const files = readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))

/** A list on the start menu: there is no run yet, and nobody rolls. */
const BEFORE_A_RUN = 'ui/testScenarios.ts'

describe('the game goes its own way', () => {
  it('is known by the time the page hears of it', () => {
    expect(goesOwnWay()).toBe(false)
    const seen: boolean[] = []
    goOwnWay(() => seen.push(goesOwnWay()))
    expect(seen).toEqual([true])
  })

  it('for good, unless it says that it will be back', () => {
    const seen: boolean[][] = []
    const look = (): void => void seen.push([goesOwnWay(), goesForGood()])
    goOwnWay(look, true)
    goOwnWay(look)
    expect(seen).toEqual([[true, false], [true, true]])
  })

  it('and there is no other door: whatever leaves the page while a run may be up goes through it', () => {
    const doors = files.filter((f) => f !== BEFORE_A_RUN).flatMap((f) => {
      const lines = readFileSync(join(process.cwd(), 'src', f), 'utf8').split('\n')
      return lines.flatMap((line, i) => (/\blocation\.(reload|replace|assign)\(/.test(line) ? [{ at: `${f}:${i + 1}`, ok: /go(OwnWay|Away)\(\(\) =>/.test(`${lines[i - 1]}${line}`) }] : []))
    })
    expect(doors.length).toBeGreaterThanOrEqual(4)
    expect(doors.filter((d) => !d.ok)).toEqual([])
    // `goAway` takes the browser's Back along (backKey.ts), and then the same door.
    const goAway = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8').split('const goAway = ')[1].split('\n}\n')[0]
    expect(goAway).toContain('goOwnWay(go)')
    expect(goAway.split('goes()')).toHaveLength(2)
    expect(goAway).not.toMatch(/\bgo\(\)/)
  })
})
