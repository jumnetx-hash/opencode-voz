# opencode-voz

Local text-to-speech plugin for [OpenCode](https://opencode.ai): it reads the latest assistant reply aloud after each turn using free Microsoft Edge neural voices (`edge-tts`). Toggle it from the chat with `/voz`.

Tested with OpenCode Desktop 2.5.1 on Windows.

## Features

- Speaks the last assistant message after a turn finishes (`session.execution.succeeded`).
- Strips markdown for natural speech and replaces fenced code blocks with a short placeholder.
- Caps spoken length (`VOZ_MAX_CHARS`, default 3000 characters).
- Skips child / subagent sessions.
- `/voz [on | off | estado]` chat command (`on`/`off` also accept `activar`/`desactivar`, `si`/`no`).
- Shared enabled flag in `%TEMP%\opencode-voz-state.json`, so every plugin instance agrees.
- Atomic per-message lock files in `%TEMP%\opencode-voz-locks\` prevent the same reply from being read twice when OpenCode instantiates the plugin several times.
- No API key needed. Edge TTS requires internet access.

## Requirements

- Windows 10/11 (audio playback uses `mciSendStringW` from `winmm.dll`).
- OpenCode Desktop 2.5.1 or newer (uses `@opencode/plugin` with `ctx.command.transform`, `ctx.session.context`, `ctx.session.synthetic` and event subscriptions). Other versions may need small API adjustments.
- Python 3.10+ with [`edge-tts`](https://pypi.org/project/edge-tts/) 7.x:

  ```powershell
  python -m pip install -U edge-tts
  ```

- Python available as `python` on `PATH`, or pointed to with `VOZ_PYTHON`. On Windows, the plugin also checks common per-user install paths under `%LOCALAPPDATA%`.

## Installation

### Install as a package

Requires `git` and access to GitHub.

```sh
opencode plugin add github:jumnetx-hash/opencode-voz
```

This installs the plugin from the repository and registers it in your global config. Python with `edge-tts` is still required (see Requirements).

### Install as a local plugin

1. Copy this folder to `%USERPROFILE%\.config\opencode\voice-plugin` (so it contains `server.ts` and `speak.py`).
2. Register it in `%USERPROFILE%\.config\opencode\opencode.json`:

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["./voice-plugin"]
   }
   ```

3. Reload OpenCode. The plugin reloads automatically when `server.ts` changes.

## Usage

| Command | Effect |
| --- | --- |
| `/voz` | Toggle reading on/off |
| `/voz on` | Enable reading aloud |
| `/voz off` | Disable reading aloud |
| `/voz estado` | Show current state |

## Configuration (environment variables)

| Variable | Default | Description |
| --- | --- | --- |
| `VOZ_VOICE` | `es-ES-ElviraNeural` | Any voice supported by Edge TTS. List them with `edge-tts --list-voices`. |
| `VOZ_RATE` | `+0%` | Speaking rate, e.g. `+10%` or `-10%`. |
| `VOZ_MAX_CHARS` | `3000` | Maximum characters sent to speech per reply. |
| `VOZ_PYTHON` | (auto) | Full path to `python.exe` if it is not on `PATH`. |

## Files

- `server.ts` — the OpenCode plugin: event subscription, markdown cleanup, queue, dedupe locks, `/voz` command.
- `speak.py` — speech helper: reads `{"text", "voice", "rate"}` from stdin, synthesizes with `edge-tts`, plays the temporary MP3 with Windows MCI, deletes it.

## Logs

Runtime activity is appended to `%TEMP%\opencode-voz.log` (`plugin voz cargado`, `leer session=...`, `/voz` commands, errors).

## Limitations

- Windows only for now; on macOS/Linux `speak.py` playback would need another player (e.g. `afplay`, `mpv`, `ffplay`).
- Edge TTS is an online service; offline use would need a local engine (SAPI, Piper, etc.).
- The spoken interface strings are in Spanish; change the literal strings in `server.ts` / `speak.py` for other languages.
- Uses undocumented-ish OpenCode plugin/session APIs that may change in future releases.

## License

MIT — see [LICENSE](LICENSE).
