# Montart for Windows

The Windows version of [Montart](../README.md): the same editor, Studio and agent as on the Mac, in Electron. How it is built is in [CONTRACT.md](CONTRACT.md).

It needs Windows 10 or 11, 64-bit. 3D is traced on the graphics chip; without a usable one it is drawn in a simpler way, and Montart says so.

## Run It

Install [Node.js](https://nodejs.org) 22 or newer, then in this folder:

```
npm ci
npm run models
npm start
```

`npm run models` fetches the small models that find faces and people, about 6 MB, and checks them.

## Build It

```
npm run dist
```

This puts two files in `dist`: `Montart-Setup-<version>.exe`, an installer that needs no admin rights, and `Montart-Portable-<version>.exe`, which runs without installing. They are not signed, so Windows may warn at the first start: choose More info, then Run anyway. It also builds from a Mac or Linux.

## Test It

| Command | What it does |
|---|---|
| `npm test` | All tests, one file at a time. Some draw in a hidden window; those for 3D also need Google Chrome |
| `npm run smoke` | Starts the real app hidden, opens a film, cuts it, adds words, exports it and checks the result |
| `npm run tour` | Goes through every page of the app hidden and saves pictures to `out/tour` |

On a new PC, run `npm run smoke` first, then `npm test`.

## What Differs From the Mac

- Films are read and written with FFmpeg, which comes with the app.
- Finding words uses whisper.cpp. Montart asks first, then downloads about 200 MB once. The sound stays on the PC.
- The free voice is the one built into Windows.
- Cleaning a voice takes away hum, hiss and fans, but less echo than on the Mac.
- A recording takes a screen or a window, not a whole app. A small red button stops it.
- Fonts are those of Windows, so words can be a little wider or narrower.
- Smoke, fire, ink and water take longer to work out.
- USDZ models and HEIC pictures cannot be read. Save them as GLB and PNG or JPEG.

## Other Agents

Turn on Other Agents under Accounts, then copy the line shown there. It joins Claude Code, Codex or any agent that speaks MCP to the film that is open, through `montart-mcp.cmd`.

What Montart brings along, and under which licence, is in [LICENSES.md](LICENSES.md).
