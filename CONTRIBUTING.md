# Contributing

## Where Things Are

| Folder | What is in it |
|---|---|
| `Sources/MontartCore` | The edit rules, notes and project files. No windows, no video |
| `Sources/MontartScene` | The Studio's engine: films written as a script, 3D, simulations, sound and checks. The app runs it as a program of its own (`Montart --scene`), so a script can be stopped at any moment |
| `Sources/MontartUI` | The screens, playback, export, sounds, Montazhier and the agent connection |
| `Sources/Montart` | The app itself, a few lines |
| `Sources/montart-shots` | A development tool that draws the screens to pictures without opening a window |

Every edit goes through `Edit.apply` in `EDL.swift`, whether a person or an agent made it. New edits belong there, with a test, so undo and locks work for free.

Montazhier talks through an `Assistant`. `ChatGPT.swift` is the one Montart has. To add your own for yourself, put it in `Sources/MontartUI/Local.swift` with a function `localAssistants(_ root: URL) -> [Assistant]`. Git ignores that file.

## Before You Send a Change

```sh
swift build --build-tests
swift test --skip-build
```

- Add a test that fails without your change.
- Keep project files readable by older versions: write a new field only when it is set.
- Never write to the person's original video.
- Anything an agent can do must be possible to undo, and must respect locked parts.
- Words on screen are plain and short. Titles use Title Case.

One test compares the edit rules with an older web version that is not in this repository. It is skipped when that is missing.
