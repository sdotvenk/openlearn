# Build and test the OpenLearn desktop app

OpenLearn ships as the Electron app in `apps/desktop`. These steps make an
unsigned installer on Linux, macOS or Windows for local testing.

Committed `package.json` files keep the `0.0.0-dev` placeholder. A release
version lives only in its git tag and is stamped in right before packaging.

## Prerequisites (all platforms)

- Node 24.22.1 (`engines` refuses other majors)
- pnpm 11.4.0 (`npm i -g pnpm@11.4.0`)
- Bun 1.4.4 (the version CI and releases use)
- Git, and network access to GitHub (the build downloads the OpenCode sidecar)

## Common steps

```sh
git clone https://github.com/sdotvenk/openlearn.git
cd openlearn
git checkout v0.1.0            # or dev for the latest work
pnpm install --frozen-lockfile
node scripts/release/stamp-version.mjs --version 0.1.0
pnpm --filter @openwork/desktop run build:electron
```

`stamp-version.mjs` edits three `package.json` files. Run
`git checkout -- apps/*/package.json` afterwards so they are not committed.

## Linux

Extra packages on Debian or Ubuntu: `build-essential python3 rpm fakeroot`.

```sh
pnpm --dir apps/desktop exec electron-builder --config electron-builder.yml \
  --linux AppImage deb tar.gz --x64 --publish never
```

Output in `apps/desktop/dist-electron/`:

- `openwork-linux-x86_64-0.1.0.AppImage`: `chmod +x` it and run it.
- `openwork-linux-amd64-0.1.0.deb`: `sudo apt install ./openwork-linux-amd64-0.1.0.deb`, then launch `openwork`.
- `openwork-linux-x64-0.1.0.tar.gz`: unpack and run `./openwork`.

The `OpenLearn Linux release` workflow runs the same build on every `v*` tag
(or by hand with a tag) and uploads the files to that tag's GitHub release.
It needs GitHub Actions enabled for the repository.

## macOS (Apple silicon or Intel)

Install the Xcode command line tools (`xcode-select --install`); the
computer use and dictation helpers are compiled with Swift.

```sh
CSC_IDENTITY_AUTO_DISCOVERY=false \
pnpm --dir apps/desktop exec electron-builder --config electron-builder.yml \
  --mac dmg zip --publish never
```

Output: `openwork-mac-arm64-0.1.0.dmg` (or `x64` on Intel). The build is not
signed or notarized, so macOS blocks it on first open. After dragging the app
to Applications, clear the quarantine flag once:

```sh
xattr -dr com.apple.quarantine /Applications/OpenWork.app
```

## Windows 10 or 11 (x64)

Use PowerShell. The helpers compile with the .NET Framework compiler that ships
with Windows. If `better-sqlite3` has to compile from source, install the
"Desktop development with C++" workload from Visual Studio Build Tools.

```powershell
pnpm --dir apps/desktop exec electron-builder --config electron-builder.yml `
  --win nsis --x64 --publish never
```

Output: `openwork-win-x64-0.1.0.exe`. It is unsigned, so SmartScreen shows
"Windows protected your PC": choose More info, then Run anyway.

## What to test

1. The app opens to course home and the window resizes cleanly.
2. Connect a model provider, then open the model picker and switch models.
3. Open a book, select text and ask about it; the answer lands on the canvas.
4. Minimize the book, explore the canvas, and come back to the same place.
5. Make a course from a chat, then quit and reopen: the course is still there.

## Run from source instead

`pnpm dev` starts the desktop app with hot reload; no packaging needed.

## Publish to the GitHub release

```sh
gh release upload v0.1.0 apps/desktop/dist-electron/openwork-*-0.1.0.* --clobber
```
