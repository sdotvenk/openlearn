# OpenLearn and upstream OpenWork

OpenLearn is a fork of [OpenWork](https://github.com/different-ai/openwork).
This page lists what OpenLearn adds, what it keeps from OpenWork, and what it
switches off or removes. Use it when you merge a newer upstream into `dev`.

The fork point is upstream commit `bf4f03d` (#8355, 13 December 2026).

## Merging upstream

```sh
git remote add upstream https://github.com/different-ai/openwork.git
git fetch upstream dev
git checkout -b claude/upstream-merge origin/dev
git merge upstream/dev
```

Resolve conflicts with these rules:

| Path | Rule |
|---|---|
| `.github/workflows/*` | Keep only `openlearn-ci.yml` and `openlearn-release-linux.yml`. Delete any workflow upstream adds or changes. |
| `.github/dependabot.yml`, `.github/codeql/` | Keep them deleted. |
| `scripts/check.mjs`, `scripts/check.test.mjs` | Keep OpenLearn's list. Add a new upstream check only if it covers code OpenLearn ships (not `ee/`, Den, the Gateway or the release lanes). |
| `apps/server/src/openlearn/`, `packages/learn-*` | OpenLearn only. Upstream never touches them. |
| The integration points below | Take upstream's change, then reapply OpenLearn's lines. They are small. |
| Updater and release URLs | Keep `sdotvenk/openlearn`. |

Then run `pnpm install` and `pnpm check` before you push.

## OpenLearn only

These do not exist upstream.

| Path | What it is |
|---|---|
| `apps/server/src/openlearn/` | Course workspaces: the course graph (`ontology.ts`), book, canvas, activities and grading, flashcards, materials and sources, media, voice, recipes, course packs, chat to course, preferences, the local toolchain, and the studio and learn MCP hosts. |
| `apps/server/src/routes/openlearn.ts` | The `/openlearn/*` HTTP routes the studio calls. |
| `apps/server/src/opencode-plugins/openlearn-materials.ts` | The OpenCode plugin that gives the tutor course materials. |
| `apps/server/test/openlearn-*.test.ts` | OpenLearn server tests (`pnpm --dir apps/server test:openlearn`). |
| `packages/learn-studio/` | The studio page: living textbook, canvas, dock, home. Built into one HTML file the server serves. |
| `packages/learn-mcp/` | OpenLearn's MCP server and its views (graphs, diagrams, step-throughs, canvas ops), rendered as MCP Apps. |
| `apps/desktop/scripts/check-packaged-imports.mjs` | Fails the desktop build when the packaged app imports a package it does not ship. |
| `docs/openlearn/` | Roadmap, self-learning design, screenshots, and this page. |
| `docs/development/build-and-test-desktop.md` | How to build and test the desktop app here. |
| `.github/workflows/openlearn-ci.yml` | The only PR and `dev` check. Three parallel jobs: `pnpm check` plus the server bundle, the app's unit tests (`pnpm --dir apps/app test:unit`), and the packaged Linux app boot with a screenshot. CI and releases use Bun 1.4.4. |
| `.github/workflows/codeql.yml` | Weekly CodeQL scan of `apps/`, `packages/` and `scripts/` on GitHub-hosted runners, plus manual runs. Replaces upstream's per-PR CodeQL. |
| `apps/desktop/scripts/packaged-boot.mjs` | Boots a packaged build with a fresh profile over CDP, checks for a working screen and saves a screenshot. `packaged-smoke.mjs` calls it instead of upstream's evals journey. |
| `.github/workflows/openlearn-release-linux.yml` | Builds Linux installers for a `v*` tag and uploads them to this repo's releases. |

### Integration points in inherited files

OpenLearn hooks into OpenWork in a few places. Expect conflicts here.

| File | OpenLearn change |
|---|---|
| `apps/server/src/server.ts`, `cli.ts` | Mount the OpenLearn routes and the studio. |
| `apps/server/src/mcp-app-host.ts` | Host the learn MCP views. |
| `apps/server/src/workspace-init.ts` | Course workspaces. |
| `apps/server/src/openwork-runtime-config.ts`, `openwork-extensions-plugin-path.ts` | Load the OpenLearn plugin. |
| `apps/server/package.json` | `build` and `typecheck` build `learn-mcp` and `learn-studio` first; `test:openlearn`. |
| `apps/app/src/react-app/shell/session-route.tsx`, `welcome-route.tsx` | Open the studio for course workspaces. |
| `apps/app/src/react-app/domains/workspace/create-workspace-modal.tsx`, `types.ts` | Create a course. |
| `apps/app/src/react-app/domains/session/sidebar/*`, `chat/session-page.tsx` | Course entries in the sidebar and session menu. |
| `apps/app/src/react-app/domains/settings/pages/advanced-view*.tsx`, `state/feature-flags-preferences.ts` | OpenLearn preferences. |
| `apps/app/src/app/lib/openwork-server.ts` | OpenLearn client calls. |
| `apps/app/src/i18n/locales/en.ts` | OpenLearn strings. |
| `apps/desktop/scripts/electron-build.mjs`, `prepare-runtime-node-modules.mjs` | Ship OpenLearn's packages in the packaged app. |
| `packages/workbook/src/*` | Exports the zip limits OpenLearn's library uses. |
| `docs/enterprise/outbound-access.json` | Hosts OpenLearn calls: jsDelivr (Pyodide) and Microsoft sign-in and Graph (OneNote sources). |
| `ee/apps/den-worker-runtime/Dockerfile.daytona-snapshot` | Copies the learn packages so the image still builds. |

### Rebrand (PR #11)

The shell is branded OpenLearn: startup, loading, error and architecture
screens (`apps/app/src/react-app/shell/brand-board.tsx`), a first-launch name
and picture card (`shell/profile-setup.tsx`, stored by the server in
`~/.config/openlearn/profile.json`), new icons and favicons, the OpenLearn
fonts and accent, and English strings that say OpenLearn. Other locales still
say OpenWork.

### OpenWork surfaces removed from the shell

The app's first screen, sidebar and settings no longer show OpenWork:

- The first screen asks "What do you want to learn?" with learning starters. The OpenWork Models hint, Cloud sign-in notice and remote access ask are gone.
- The sidebar footer is the student's profile (it opens Settings) and a feedback button. There is no Cloud sign-in, docs link or Connect status.
- Feedback and bug reports open a new issue on `sdotvenk/openlearn` (`apps/app/src/app/lib/feedback.ts`).
- AI Providers lists only the keys on this device. The organization section and the OpenWork Models row are gone.
- Library has no Cloud sign-in banner or locked hosted connectors. Advanced has no organization server or Cloud MCP diagnostics.
- User-facing English strings that named the app say OpenLearn. Strings naming OpenWork's hosted services (Cloud, Den, Models, Gateway, Connect) are left for the code that is still to be deleted.

### Shell theme

`apps/app/src/styles/openlearn-theme.css` gives the inherited shell the studio's Slate and chalk palette: the neutral scales become paper-to-ink, the sidebar and title bar sit on the dotted board, and pages sit on a paper panel. Night mode uses the studio's warm night page. Keep this file when merging; take upstream's `colors.css` as is.

### App identity

The packaged app is OpenLearn: app ID `io.github.sdotvenk.openlearn`, product
name OpenLearn, Linux executable `openlearn`, and installers named
`openlearn-<os>-<arch>-<version>`. The app keeps its settings in
`~/.config/io.github.sdotvenk.openlearn` (macOS: `~/Library/Application
Support/io.github.sdotvenk.openlearn`). Upstream uses `com.differentai.openwork`;
keep OpenLearn's ID when merging. The deep link scheme is still `openwork://`
and the server's own config is still `~/.config/openwork`.

## Inherited and kept

OpenLearn runs on these unchanged, so take upstream fixes for them:

- The OpenCode engine and its pinned version (`constants.json`).
- The local server (`apps/server`): sessions, files, permissions, MCP.
- The desktop shell (`apps/desktop`, Electron) and the React app (`apps/app`).
- The MCP App host and artifacts (`packages/mcp-apps`, `packages/artifacts`).
- Shared packages such as `packages/ui`, `packages/types` and `packages/codemode`.

## Switched off or removed

### Hosted services (PR #12)

OpenWork's hosted services stay in the code but are off by default, so upstream
merges stay clean. One switch list turns them on:
`VITE_OPENLEARN_OPENWORK_SERVICES` (app) and `OPENLEARN_OPENWORK_SERVICES`
(server), with `cloud`, `models`, `connect`, `computers`, `analytics` or `all`.

| Service | Off means |
|---|---|
| `cloud` | No OpenWork Cloud sign-in, account, usage or devices settings. |
| `models` | No OpenWork Models gateway or Free relay; OpenCode Zen is the free model. |
| `connect` | No Connect deep links. |
| `computers` | No computer use. |
| `analytics` | No PostHog key, no analytics. |

The welcome, model choice and attribution screens were deleted, and `/welcome`
redirects to `/session`.

### Updates and releases

The updater, release channels and electron-builder publish to
`sdotvenk/openlearn` instead of `different-ai/openwork`
(`apps/desktop/electron/updater.mjs`, `apps/app/src/app/lib/release-channels.ts`,
`apps/desktop/electron-builder.yml`).

### CI

Upstream's 60 workflows ran on paid Blacksmith runners or needed OpenWork's
secrets and infrastructure, so they were deleted: Quick check, the macOS and
Windows release and alpha lanes, per-PR CodeQL (now a weekly scan), the fork contributor screen, Den,
Gateway and Enterprise jobs, deploys, evals and scheduled jobs.
`.github/dependabot.yml` and `.github/codeql/` were deleted too; the weekly scan configures itself inline.
`.github/scripts/` and `.github/actions/` stay so upstream merges apply.

`pnpm check` dropped the checks for code OpenLearn does not ship: Den, the
Gateway, email, Enterprise docs, the API contract, spec lint, the feature
registry's Helm chart, the isolated release lane, the macOS release verifiers
and the OpenWork Cloud remote-session runner. It runs at most one
check per CPU at a time.

### Not used

`ee/` (Den, the Gateway, Enterprise), `evals/`, `infra/`, `packaging/helm` and
the cloud sandbox packages stay in the tree for merges but are not built,
tested or shipped by OpenLearn.
