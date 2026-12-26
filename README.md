# Montart

A free video editor for Mac and Windows with an AI editor inside.

You watch the film and say what is wrong with it. Montazhier, the editor in the side panel, makes the change in front of you, and Undo takes any of it back. Montazhier is Albanian for a film editor.

![Montart with a film open](docs/montart.png)

## What It Does

- **Edit by hand:** cut, trim, slip, roll, speed, zoom, volume, text, captions, looks and transitions, all with undo.
- **Edit by asking:** Montazhier sees the film, reads the words in it and edits it. Claude Code, Codex or any agent that speaks MCP can do the same from outside.
- **Leave notes:** write "too slow here" on a moment, and Montazhier works through your notes one at a time.
- **Start from an idea:** Montazhier writes story cards, you change what you like, and Montart turns them into a film with a voice, music and sound effects.
- **Draw a film from nothing:** in the Studio, say what you want and Montazhier writes it as a script: moving type, charts, 3D scenes, falling and flowing things, music and sounds that land on the picture. Change it by asking, with sliders or in the script itself. Titles without a background go straight into the film you have open.
- **Work with footage:** follow something that moves, hold a shaky video steady, take away a green screen, use a `.cube` colour table.
- **Make Shorts:** pick the best moments of a long film and save them tall, with captions.
- **Check before export:** finds cut off text, overlapping words, empty frames, and music that covers the voice.

Your videos stay on your Mac. Montart never changes the original file, and it has no account and no tracking of its own. Montazhier, and any agent you connect, gets the pictures and words it asks to see, under the terms of the AI service behind it.

## Get It

| Your computer | How |
|---|---|
| **Windows** 10 or 11, 64-bit | Download `Montart-Setup` from [Releases](https://github.com/kevingabeci/montart/releases). It is not signed yet, so Windows may warn you: press **More info**, then **Run anyway**. |
| **Mac** with macOS 14 or later | Build it as below. There is no ready download yet. |

Both open the same project files. The Windows app is new and lives in [`windows`](windows), with its own [README](windows/README.md).

## Build It On a Mac

You need macOS 14 or later and Xcode 16 or later.

```sh
git clone https://github.com/kevingabeci/montart
cd montart
tools/build-app
open build/Montart.app
```

The first build downloads one library, the [Rive runtime](https://github.com/rive-app/rive-ios), which draws the logo.

## Set Up Montazhier

Montazhier works with your own ChatGPT plan, through [Codex](https://developers.openai.com/codex/cli) on your Mac.

1. Install Codex, for example with `brew install --cask codex`.
2. Open Montart, press the person icon beside the name, and press **Continue with ChatGPT**.
3. Allow it in the browser, then ask for a change in the **Montazhier** tab.

What you ask counts toward your ChatGPT plan's limits. Montart has a sign-in of its own, kept in a file only you can read, and never uses the one in your Codex. **Sign Out** ends it. Codex runs here with only Montart's tools, without a shell and without leave to change files.

## Connect Another Agent

1. Open Montart, press the person icon beside the name, and turn on **Other Agents**.
2. Press **Copy for Claude Code** or **Copy for Codex**, and paste the line in Terminal once.
3. Open a video in Montart, start your agent, and tell it what to change.

For any other agent, add an MCP server that runs `Montart.app/Contents/MacOS/Montart --mcp`.

The connection works only on your Mac, only for your user, and only while the switch is on. An agent can edit the open film, start a new one, save clips and make sounds. It cannot delete your videos, run commands or change parts you locked.

## Voice, Music and Sound Effects

These come from [ElevenLabs](https://elevenlabs.io) through its command line program, and they use your own ElevenLabs credits. An agent may make at most 40 sounds and 4,000 spoken letters for one request, or in an hour when it connects from outside. Without ElevenLabs, Montart can use the voice built into your Mac.

The Studio needs none of this: it makes its own music and sounds on your Mac, for free.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Montart is young, so bug reports with a short video or the exact steps help the most.

## License

[MIT](LICENSE). The Rive runtime is MIT too. Montart is not made by or connected to Anthropic, OpenAI or ElevenLabs.
