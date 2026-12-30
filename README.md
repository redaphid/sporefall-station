# Sporefall Station

A top-down co-op roguelite for car rides with **zero cell service**: up to 4 players
over **Bluetooth LE**, one phone hosting the authoritative sim, everything bundled
offline in a Capacitor Android app.

> **Just want to play?** See **[docs/play.md](docs/play.md)** — play in a browser
> (always current) or install the Android app (install once, auto-updates).
> Shipping/CI setup lives in **[docs/deploy.md](docs/deploy.md)**.

Procedurally generated city floors ·
missions (steal the canister, take out the boss) · wardens, misdeed and alarm ·
lockpicking, chloroform, grenades, downed-teammate revives.

## Play in a browser (dev)

```bash
pnpm install
pnpm run dev            # http://localhost:5173
```

- **Move** WASD/arrows · **Attack** J/Space or left mouse button (the mouse aims, unless you have joined with a controller; the right button tells you what it is) · **Roll** F/left Ctrl · **Interact** K/E · **Grenade** L/Shift · **Throw what you carry** Q/G
- URL params skip menus: `?mode=solo&seed=7`
- **Local co-op test**: open two tabs — `?mode=host&room=x` and
  `?mode=join&room=x&transport=tabs` (BroadcastChannel transport with fake latency).

## Android build

### Just want the APK? Download it (no build needed)

Every push to `main` and every PR builds `app-debug.apk` in CI (the **android-apk**
workflow). Grab it without a toolchain:

- **From a workflow run:** GitHub → **Actions** → **android-apk** → newest green run →
  **Artifacts** → `sporefall-debug-apk`. Unzip → `app-debug.apk`.
- **From a Release:** publishing a GitHub Release attaches the APK as `sporefall.apk`.
  (Releases only get an APK once one is *published* — draft/absent releases show none.)

Then sideload: enable "install unknown apps", copy the `.apk` to the phone, tap it —
or `adb install -r app-debug.apk`.

### Build it yourself

Use the newest JDK (27 at the time of writing). At least 21 is required (Capacitor 8 compiles at Java 21 — an older JDK fails
with `invalid source release: 21`) and the **Android SDK**.

```bash
pnpm install
pnpm run build:apk      # builds web -> cap sync -> gradle assembleDebug
pnpm run install:apk    # adb install -r ... to an attached phone
```

`build:apk` auto-locates a JDK 21+ and the Android SDK, so it works even when your
default `java` is older. Override either by exporting `JAVA_HOME` / `ANDROID_HOME`
first. The APK lands at `android/app/build/outputs/apk/debug/app-debug.apk`.

### 2-phone BLE test (the point of all this)

1. Install the APK on both phones, turn on airplane mode, **leave Bluetooth on**.
2. Phone A: **Host co-op** → wait in lobby.
3. Phone B: **Join co-op** → grant Bluetooth permissions → tap the host in
   the scan list → wait in lobby.
4. Phone A: **Start game**. Complete a mission, hit the exit, next floor.

Host = BLE peripheral (advertises the game service), clients = centrals.
Client inputs ride write-without-response; state comes back as directed notifications.

## Architecture (see `docs/` and the plan in git history)

- `src/game/` — pure deterministic-friendly sim: fixed 30Hz tick, seeded PRNG
  (levels regenerate bit-exact from `seed+floor` on every device — layout never
  crosses the wire), lite-ECS entities, systems as functions. No DOM/pixi/net imports
  (enforced by eslint).
- `src/net/` — transport abstraction (`BroadcastChannelTransport` dev,
  `BleHostTransport`/`BleClientTransport` device), length-prefixed stream framing,
  two-lane send queue (reliable FIFO + latest-wins snapshot slot, one packet in
  flight — BLE can't be flooded by construction), ~10-byte binary entity snapshots
  at 10Hz with per-peer interest filtering.
- `src/app/` — the solo/host/client seam: `HostSession` (solo = host with no peers),
  `NetHostSession`, `NetClientSession` (own-player prediction via the shared
  `moveAndCollide`, rewind-replay reconciliation, smoothing for remotes).
- `src/render/` — PixiJS v8, chunk-culled tilemap, sprite pool, DPR capped at 2.
  All art is generated colored shapes; swap `src/render/art.ts` for a real tileset.

## AI-native ECS

A first-class goal of this project: the engine is built to be **instrumentable by
Claude and by tests** — not just playable. The sim is a pure function of a seeded
PRNG plus a per-tick input command, so any moment of play is reproducible
bit-for-bit, which makes the world legible to an AI agent and to rigorous tests.

- **Set world state exactly, then run the systems.** `serializeWorld`/
  `deserializeWorld` (`src/game/serialize.ts`) round-trip the *entire* world —
  entities, events, mission, and the PRNG stream position — losslessly to/from
  JSON. `src/game/testkit.ts` (`loadFixture` · `runTicks` · `expectWorldEqual`)
  turns those JSON snapshots into fixtures: load an exact state, tick the real
  systems, assert on the result. Replays are byte-identical.
- **Live inspection & mutation.** Under `?debug`, the phone's webview dials out to a
  WebSocket debug hub; an MCP server (`tools/mcp-debug`) exposes verbs to
  read/get/set/spawn/kill/teleport entities,
  read events, dump/load a whole world, and step ticks — so Claude can reason about
  and alter runtime state. The `.claude/skills/ecs-debug` skill packages the attach
  procedure; see `CLAUDE.md`.
- **Claude → player communication & annotation** are on the same substrate
  (draw/label on screen, tap-to-inspect entities) so the agent can explain the world
  it's reasoning about.
- **Every feature is tested this way.** Strict, exhaustive, *adversarial* TDD that
  sets world state exactly, runs the systems, and — via the `e2e/` recorder
  (`record()` in `e2e/lib.mjs`, playwright + ffmpeg) — produces an **output video**
  of the scenario alongside the state assertions.

## Tests

```bash
pnpm test                              # 550+ unit/sim tests (determinism, netcode, combat, serialize)
pnpm exec tsx scripts/test/mp-smoke.ts      # 2-tab co-op end-to-end (needs `pnpm run dev` running)
pnpm exec tsx scripts/test/dump-level.ts 7  # eyeball a generated city as ASCII
pnpm run e2e                           # deterministic recorded video + state-assert scenarios
```

Fixtures + exact-state replay live in `src/game/__fixtures__/` and `src/game/testkit.ts`.

## Reconnect after a drop

A mid-game link drop (BLE radios in cars do this) is survivable: the host parks
the avatar as a stunned "ghost" for five minutes and remembers a rejoin token; the client
auto-reconnects (`transport.reconnect()` on all three client transports) and
re-Hellos with `{slot, token}` to reclaim the same avatar mid-run. Proven
end-to-end by `scripts/test/reconnect-smoke.ts` (simulated drop over the dev
transport). Real-radio behavior still needs on-phone testing.

Closing the game and joining again works the same way: the phone keeps its slot
and token in storage (`src/app/keptPlace.ts`), one tab at a time, so the same
friend gets their own body back (`e2e/ws-come-back.mjs`).

Nothing hunts or hurts the body of a friend whose phone is asleep or away, until their first
press (`src/game/asleep.ts`). When the five minutes are up the body goes, and any keycard on
it stays on the floor.

The crew is told, once: a phone silent for four seconds "went quiet", one that quit
"left the run", and either "is back" when it is (`src/app/crewWatch.ts`,
`e2e/ws-crew-news.mjs`).

## Known gaps / next up

- BLE transports + reconnect are code-complete but not yet verified on physical
  phones (emulators have no Bluetooth).
- Remaining content ideas: shop/bribe economy, second mission per floor,
  real tileset via `art.ts` swap.
