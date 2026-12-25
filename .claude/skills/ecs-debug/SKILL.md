---
name: ecs-debug
description: Attach to the running Sporefall Station ECS engine to inspect, mutate, snapshot/restore, and single-step the live world. Use when debugging or reasoning about game runtime state — connecting via the debug hub/MCP, dumping or loading an exact WorldJson, stepping N ticks, reading entities/events, discovering component shape via the schema verb, or attaching a real JS debugger with `node --inspect`. Ports: hub 7810, MCP 7811.
---

# ECS debug: attach & inspect the live world

A deterministic ECS sim with a live WebSocket debug bridge. Everything runs via
`npx tsx` (no build step). Reference: `docs/ecs-debugging.md` (contract +
determinism) and `docs/ecs-debug-harness.md` (transport + harness verbs).

**If a human is watching/playing the live game while you work:** keep them in the
loop through the game UI, not just the terminal — post short, `ttlTick`-limited
`annotate` banners for presence and notable findings (see the `observer` skill's
"talk to the player THROUGH THE GAME UI" rule).

Ports: **hub 7810**, **MCP 7811**. The debug surface is dev-only (behind
`?debug`) and never in a release build.

## 1. Start the hub (relay, on the laptop)

```sh
npx tsx tools/debug-hub/hub.ts            # ws://0.0.0.0:7810
```

## 2. Connect a "game" — pick ONE

**A. A real/live game (phone or browser tab):** serve the app and open it with
`?debug`. The channel dials the hub derived from whoever served the page.

```sh
npm run dev                               # then open http://<laptop-ip>:5173/?debug
```

**B. Headless (no phone, no render loop):** attach the harness backend — a full
co-op session driven by verbs.

```sh
npx tsx tools/debug-harness/host.ts       # registers as a "game" on the hub
```

Confirm what's connected — call the MCP `games` tool: id, name, `live?`,
`ticking?` (`null` = no tick reported/headless, `false` = a real-time tick
stopped advancing, `true` = advancing; `live` does not imply `ticking`),
gameOver, last-seen.

## 3. Drive it — MCP tools

The MCP server exposes the verb surface as typed tools. Reads: `game_state`
(tick/seed/floor/counts), `schema` (live component/archetype shape),
`list_entities` (every entity, verbatim JSON), `inspect` (one entity), `events`,
`games`, `select_game`. Writes: `set_entity` (deep-merge a patch), `set_field`,
`spawn`, `kill`, `teleport`, `add_mod`, `set_behavior`, `annotate`,
`clear_annotations`, `restore_world`, `step`. Escape hatch: `command` (raw verb
line). A failed verb returns `isError: true` with an `ERROR: …` block.

Writes are deferred onto the sim step and race a live game's frame loop — on a
live ~30 tps game the edit lands on the next tick, and `step` only means anything
on a paused/headless game. `select_game` is server-wide (one shared bridge), not
per-client.

## 4. Snapshot / inject an EXACT world state

`dump_world` → lossless `WorldJson` (entities + RNG stream position).
`restore_world` puts it back exactly, in place — byte-identical on every
subsequent tick. Use it to pin a scenario and reset to it precisely.

## 5. Single-step the sim

The `step` tool advances `n` deterministic ticks with neutral input (default 1).
30 ticks = 1s. Only meaningful on a paused/headless game — a live game already
ticks ~30/s, so there the world advances without you.

Loop `restore_world` → tweak with `set_entity`/`spawn` → `step N` →
`dump_world`/`game_state` to run a controlled, reproducible experiment.

## 6. Read runtime state via MCP (for Claude)

Start the server (opens its own debugger link to the hub):

```sh
npx tsx tools/mcp-debug/server.ts          # http://localhost:7811/mcp
```

`.mcp.json` — Streamable HTTP, **not** SSE:

```json
{ "mcpServers": { "sporefall-ecs-debug": { "type": "http", "url": "http://localhost:7811/mcp" } } }
```

Tools: `games`, `select_game`, `game_state`, `schema`, `list_entities`, `inspect`,
`events`, `dump_world`, `restore_world`, `step`, `set_entity`, `set_field`,
`spawn`, `kill`, `add_mod`, `behaviors`, `set_behavior`, `annotate`,
`clear_annotations`, `list_selected`, `teleport`, `command`, plus the
session/record tools (`session_create` … `replay`, `save_world`, `load_world`).
A failed verb comes back as `isError: true` with an `ERROR: …` text block.

## 7. Reason about unfamiliar entities

Run `schema` for the world's shape (kinds, archetypes, every component field with
its types + nested keys — derived from live entities, so new components appear
automatically), then `get <id>` for one entity's actual values. Cross-reference
the two.

## 8. Attach a REAL JS debugger (breakpoints in the sim)

`scripts/test/inspect-world.ts` loads a `WorldJson` and runs the pure sim
headless — no render/net — so you can break inside `src/game/**`.

```sh
# run it:
npx tsx scripts/test/inspect-world.ts src/game/__fixtures__/mid-run.json 30
npx tsx scripts/test/inspect-world.ts --new 20260715 1 30

# debug it (Chrome DevTools / VS Code):
node --inspect-brk --import tsx scripts/test/inspect-world.ts src/game/__fixtures__/mid-run.json 30
#   → open chrome://inspect, click "inspect". Pauses at the `debugger` line with
#     `world` loaded; set breakpoints in src/game/** and resume. Each tickWorld
#     runs the whole sim step under the debugger.
```

Grab a live world first with the MCP `dump_world` tool and pass it in.

## Verify the harness itself

```sh
npx vitest run src/debug/                             # verb / harness / channel / record unit tests
npx vitest run src/debug/verbs.serialize.test.ts      # dump/load/step/schema (happy + adversarial)
```
