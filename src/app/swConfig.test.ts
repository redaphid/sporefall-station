import { readdirSync, readFileSync } from 'node:fs'
import { join, matchesGlob, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  frontPageOf,
  keepFrontPageAs,
  SW_CLEANUP_OUTDATED_CACHES,
  SW_GLOB_PATTERNS,
  SW_MAX_FILE_BYTES,
  SW_NAVIGATE_FALLBACK_DENYLIST,
  SW_RUNTIME_CACHING,
  SW_TAKEOVER,
} from './swConfig'

const ORIGIN = 'https://sporefall.hypnodroid.com'
const matches = (pathname: string): boolean =>
  SW_RUNTIME_CACHING.some((rule) => rule.urlPattern({ url: new URL(pathname, ORIGIN), sameOrigin: true }))
const denied = (pathname: string): boolean => SW_NAVIGATE_FALLBACK_DENYLIST.some((re) => re.test(pathname))

describe('the version endpoint is never cached by the service worker', () => {
  // If the SW ever answered /ota/check from cache, this client could never
  // observe a new version — the update feature would go quiet and stay quiet,
  // with nothing on screen to say so. Three independent ways it could happen,
  // so three assertions.

  it('is not matched by any runtime-caching rule', () => {
    expect(matches('/ota/check')).toBe(false)
    expect(matches('/ota/version.json')).toBe(false)
  })

  it('is not precached — no glob pattern reaches into ota/', () => {
    expect(SW_GLOB_PATTERNS.some((p) => p.includes('ota'))).toBe(false)
    // Nor via a catch-all that would sweep it up incidentally.
    expect(SW_GLOB_PATTERNS.some((p) => p === '**/*' || p.startsWith('**'))).toBe(false)
  })

  it('is excluded from the navigation fallback', () => {
    expect(denied('/ota/check')).toBe(true)
  })

  it('still caches the art it is supposed to', () => {
    expect(matches('/themes/settlement/manifest.json')).toBe(true)
    expect(matches('/themes/swampspace-mine/tiles.png')).toBe(true)
    expect(matches('/sprites/city/mutant.png')).toBe(true)
  })

  it('but no file of a theme that has a pack: that would answer for a month, whatever was published since', () => {
    // Asked for only when the pack is broken, and then it must be this build's.
    expect(matches('/themes/swampspace/tiles/floor-0.png')).toBe(false)
    expect(matches('/themes/swampspace-hires/tiles/floor-0.png')).toBe(false)
  })

  it('says so in one breath: the matcher is copied into sw.js as text, and can name nothing from here', () => {
    for (const { urlPattern } of SW_RUNTIME_CACHING) {
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      const alone = new Function(`return (${urlPattern.toString()})`)() as typeof urlPattern
      expect(alone({ url: new URL('/themes/settlement/x.png', ORIGIN), sameOrigin: true })).toBe(true)
      expect(alone({ url: new URL('/themes/swampspace/x.png', ORIGIN), sameOrigin: true })).toBe(false)
    }
  })

  it('never caches a cross-origin request', () => {
    expect(
      SW_RUNTIME_CACHING.some((rule) =>
        rule.urlPattern({ url: new URL('https://evil.example/themes/x.png'), sameOrigin: false }),
      ),
    ).toBe(false)
  })
})

describe('the navigation fallback never swallows a real download', () => {
  it('lets the APK short-links reach the network', () => {
    for (const path of ['/download', '/download/sporefall.apk', '/get']) {
      expect(denied(path), `${path} must not be answered with index.html`).toBe(true)
    }
  })

  it('keeps the multiplayer relay off the fallback', () => expect(denied('/ws/car')).toBe(true))

  it('serves the scene gallery as its own page, precached, never as the game shell', () => {
    expect(SW_GLOB_PATTERNS).toContain('scenes.html')
    expect(denied('/scenes.html')).toBe(true)
    expect(denied('/scenes')).toBe(true)
    expect(denied('/scenes-of-a-misdeed')).toBe(false)
  })

  it('still falls back for ordinary deep links', () => {
    expect(denied('/')).toBe(false)
    expect(denied('/asset-showcase-not-really')).toBe(true) // prefix rule, intentional
  })
})

describe('the offline copy is of one version, whoever answers while a deploy goes round', () => {
  const entry = (url: string, revision: string | null = null) => ({ url, revision, size: 7 })
  const LIST = [entry('assets/index-9f2a1c.js'), entry('index.html', 'e983'), entry('scenes.html', 'a1'), entry('themes/index.json', 'b2')]
  const keep = (list = LIST, version = '2588') => {
    const put: string[][] = []
    const { manifest } = keepFrontPageAs(frontPageOf(version), (...files) => void put.push(files))(list)
    return { manifest, put }
  }

  it('keeps the front page under a name that no other version has', () => {
    const { manifest, put } = keep()
    expect(manifest.map((e) => e.url)).toEqual(['assets/index-9f2a1c.js', 'assets/front-2588.html', 'scenes.html', 'themes/index.json'])
    expect(put, 'and the build puts it there').toEqual([['index.html', 'assets/front-2588.html']])
    expect(frontPageOf('2589')).not.toBe(frontPageOf('2588'))
  })

  it('never asks for /index.html: that is the one name both versions answer to', () => {
    expect(keep().manifest.some((e) => e.url === 'index.html')).toBe(false)
  })

  it('still knows when the same version was built anew', () => {
    expect(keep().manifest[1].revision).toBe('e983')
  })

  it('the other version has no such file, and says so instead of handing out its own page', () => {
    // src/worker/router.ts: a 404 under /assets/, the front page anywhere else.
    expect(frontPageOf('2588')).toMatch(/^assets\//)
  })

  it('makes a name of any version there is', () => {
    for (const version of ['2588+', 'dev', '', '../../etc', 'a b']) expect(frontPageOf(version), version).toMatch(/^assets\/front-\w+\.html$/)
  })

  it('no page in the list: no build, rather than a copy that opens nothing', () => {
    expect(() => keep([entry('assets/index-9f2a1c.js')])).toThrow(/index\.html/)
  })

  it('is what the build does, and what every deep link gets', () => {
    const build = readFileSync('vite.config.ts', 'utf8')
    expect(build).toMatch(/^ *navigateFallback: frontPageOf\(appVersion\),$/m)
    expect(build).toMatch(/^ *manifestTransforms: \[keepFrontPageAs\(frontPageOf\(appVersion\), \(from, to\) => copyFileSync\(/m)
  })
})

describe('the navigation fallback never swallows a Worker-served path', () => {
  // Everything here is answered by src/worker/index.ts, and everything here can
  // be reached by a human TAPPING a link — which is a navigation, the one
  // request kind the fallback rewrites. A missing entry is invisible from the
  // outside: the game loads at the wrong URL, at status 200, with no console
  // error. Reproduced in Chrome against production before this line existed —
  // /review/<key>.png rendered the start menu, `fromServiceWorker: true`.
  it('lets a published review image reach the network', () => {
    for (const path of [
      '/review/art-prop-audit/chair-final-ba-5c220f90.png',
      '/review/fix-review-route-sw/shot-0a1b2c3d.webp',
    ]) {
      expect(denied(path), `${path} must not be answered with index.html`).toBe(true)
    }
  })

  it('keeps the beta builds off the fallback too', () => {
    expect(denied('/betas')).toBe(true)
    expect(denied('/betas/pr-81/')).toBe(true)
  })

  it('covers the shared debug-state route as well', () => {
    // Not a live bug — the game only reaches /state with fetch(), which the
    // fallback never rewrites. This is for the id pasted into an address bar.
    expect(denied('/state')).toBe(true)
    expect(denied('/state/9f3a2b')).toBe(true)
  })

  it('is scoped to the route, not to the word', () => {
    // `/^\/review\//` needs the trailing slash, unlike the deliberate prefix
    // rule for /asset-showcase — so a future in-game route is not denied by
    // accident just because it starts with the same letters.
    expect(denied('/reviewing-the-run')).toBe(false)
  })
})

describe('the worker never takes over on its own', () => {
  // This is what keeps a half-old/half-new page from existing at all. With
  // skipWaiting the browser activates the new worker the instant it installs,
  // so an open tab runs OLD code against a NEW precache whose predecessor has
  // just been cleaned up underneath it. The swap must be the app's decision
  // (updatePolicy.ts), which means this stays false.
  it('does not skip waiting', () => expect(SW_TAKEOVER.skipWaiting).toBe(false))

  it('still claims clients, which is only reachable once it activates', () => {
    // Safe precisely BECAUSE skipWaiting is false: a worker that cannot
    // activate early cannot claim early. It earns its keep on a first-ever
    // install, where there is no previous worker and an unclaimed page would
    // not be offline-capable until the next launch.
    expect(SW_TAKEOVER.clientsClaim).toBe(true)
    expect(SW_TAKEOVER.skipWaiting, 'clientsClaim is only safe while this is false').toBe(false)
  })

  it('still drops superseded precaches once it DOES activate', () => {
    expect(SW_CLEANUP_OUTDATED_CACHES).toBe(true)
  })
})

describe('the offline shell is still complete', () => {
  const kept = (path: string): boolean => SW_GLOB_PATTERNS.some((p) => matchesGlob(path, p))
  const shipped = (dir: string): string[] =>
    readdirSync(join('public', dir), { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(relative('public', f.parentPath), f.name))

  it('precaches the app shell, and both themes the Settings offer', () => {
    // swampspace-hires falls back to swampspace, so offline play needs BOTH.
    for (const needed of ['index.html', 'scenes.html', 'assets/index-9f2a1c.js', 'assets/art-0079d59e3ffe.bin', 'themes/index.json', 'themes/swampspace-hires/manifest.json', 'themes/swampspace/manifest.json', 'playable/ambush.webp']) {
      expect(kept(needed), needed).toBe(true)
    }
  })

  it('not one of the two thousand art files: a first visit is on somebody’s phone plan', () => {
    const art = shipped('themes').filter((f) => f.endsWith('.png'))
    expect(art.length).toBeGreaterThan(1900)
    expect(art.filter(kept)).toEqual([])
    // Everything else of a packed theme is kept, or it would be missing offline: the
    // pack holds PNGs and nothing else. (The curation notes are for us.)
    const rest = [...shipped('themes/swampspace-hires'), ...shipped('themes/swampspace')].filter((f) => !/\.(png|md)$/.test(f))
    expect(rest.length).toBeGreaterThan(1)
    expect(rest.filter((f) => !kept(f))).toEqual([])
  })

  it('keeps the light art, so a second visit asks the network for no art at all', () => {
    // The pack is 2.8 MB. Workbox drops anything over its own 2 MiB unless told.
    expect(SW_MAX_FILE_BYTES).toBeGreaterThan(3_500_000)
    expect(readFileSync('vite.config.ts', 'utf8')).toContain('maximumFileSizeToCacheInBytes: SW_MAX_FILE_BYTES')
  })

  it('and keeps it out of the phone app, which has the files already', () => {
    expect(readFileSync('.github/workflows/deploy-web.yml', 'utf8')).toMatch(/zip -q -r -X .*-x "ota\/\*" "assets\/art-\*\.bin"/)
    expect(readFileSync('scripts/build-apk.sh', 'utf8')).toMatch(/pnpm run build\n(#.*\n)*rm -f dist\/assets\/art-\*\.bin\npnpm exec cap sync/)
  })

  it('leaves the 7 MB legacy sprite pack out of the install', () => {
    expect(SW_GLOB_PATTERNS.some((p) => p.startsWith('sprites/'))).toBe(false)
  })
})
