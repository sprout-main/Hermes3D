# Agent Instructions

Keep repository instructions generic and safe for open source.

This repo is the Hermes3D frontend. It talks to the Hermes backend over the gateway WebSocket protocol and does not contain the backend itself.

When the user asks for changes, they are asking for changes to this app. Apply solutions here, and treat the gateway protocol and the Hermes HTTP API as external contracts you read rather than edit.

If you use local private overlay instructions, keep them outside the repository and do not commit them here.

Do not commit personal, environment-specific, or secret instructions to this repository.

## Development environment instructions

### Service overview

Hermes3D is a Next.js 16 frontend (TypeScript, React 19, Three.js, Phaser) for the Hermes backend. It runs a custom Node.js server (`server/index.js`) that bundles a same-origin WebSocket proxy to the upstream gateway. No database or Docker is required. The only hard system dependency is Node.js 20+ with npm 10+.

### Running the app

- `npm run dev` starts the dev server on port 3000 via the custom server (`node server/index.js --dev`).
- `npm run hermes-adapter` starts the bundled Hermes gateway adapter (`server/hermes-gateway-adapter.js`) on `ws://localhost:18789`. `npm run demo-gateway` starts the mock gateway instead.
- The app requires a running gateway to show agent data. Without one, the UI loads but shows the gateway connection form. This is expected and not an error.
- `.env` is copied from `.env.example`; see `README.md` "Configuration" for variable descriptions.

### Lint, typecheck, and tests

- `npm run lint` — ESLint. Baseline 2026-12-11: passes (exit 0) with 0 errors and 9 warnings (`AgentChatPanel.tsx`, `AgentsPageScreen.tsx`, `OfficeScreen.tsx` x5, `JukeboxPanel.tsx`, `GatewayClient.ts`). No `RetroOffice3D.tsx` error was present in that run (the file lints clean on its own); any new `RetroOffice3D.tsx` lint error is owned by the experience department.
- `npm run typecheck` — `tsc --noEmit`. Baseline 2026-12-11: passes (exit 0), including `agentChatPanel-*.test.ts` — `onOpenSettings` is a current optional prop of `AgentChatPanelProps` in `src/features/agents/components/AgentChatPanel.tsx`, not a stale prop.
- `npm run test:ci` — Vitest unit tests in single-run mode (`vitest run`; `npm run test -- --run` is equivalent). Baseline 2026-12-11 (full `npx vitest run`): 183 of 184 test files passed, 1223 of 1224 tests passed; the only failure is `tests/unit/colorSemanticsGuard.test.ts` > "blocks raw hue utility classes in color-owned UI files" (4 amber-class offenders in `GatewayConnectScreen.tsx`). The `agentChatPanel-*.test.ts` subset passes: 5 files, 28 tests.
- `npm run verify` — runs `lint`, then `typecheck`, then `test:ci`, then `smoke:dev-server`.
- `npm run e2e` — Playwright E2E tests; requires `npx playwright install` first.
- `npm run smoke:dev-server` — starts the dev server on a random port and verifies HTTP response.

### Build

- `npm run build` — Next.js production build.

### Gotchas

- `npm run studio:setup` is interactive (TTY prompts) — avoid running it in non-interactive cloud environments.
- Vitest runs in watch mode by default; always pass `--run` for CI/cloud agent use.
