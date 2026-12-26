# Licences

Montart itself is under the MIT licence. It comes with, or fetches, the work of others:

## Separate programs

Montart starts these as programs of their own, with a list of arguments, and reads what they write. They are not linked into Montart, and may be replaced by another build of the same program.

| Program | Licence | Where it comes from |
| --- | --- | --- |
| FFmpeg 6.1.1 (`ffmpeg.exe`), with x264, x265, libvpx and others inside | GNU GPL, version 3 or later | Built by gyan.dev, <https://www.gyan.dev/ffmpeg/builds/>, through [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) |
| ffprobe (`ffprobe.exe`), part of FFmpeg | GNU GPL, version 3 or later | Built by Zeranoe, through [ffprobe-static](https://github.com/joshwnj/ffprobe-static) |

Both lie in `resources\app.asar.unpacked\node_modules`. The licence is in `ffmpeg.LICENSE.txt` beside Montart and at <https://www.gnu.org/licenses/gpl-3.0.html>.

The source code: FFmpeg, <https://ffmpeg.org/releases/ffmpeg-6.1.1.tar.xz> and <https://git.ffmpeg.org/ffmpeg.git>; x264, <https://code.videolan.org/videolan/x264>; x265, <https://bitbucket.org/multicoreware/x265_git>; the other libraries are named with their versions on the page of the build above. FFmpeg is a trademark of Fabrice Bellard.

## Fetched only when you say yes

To find words, Montart asks first and then fetches these once:

| What | Licence | Where it comes from |
| --- | --- | --- |
| whisper.cpp 1.9.2, a separate program | MIT | <https://github.com/ggml-org/whisper.cpp> |
| The Whisper speech model, small, made smaller | MIT, by OpenAI | <https://huggingface.co/ggerganov/whisper.cpp> |

## Inside the app

| What | Licence | Where it comes from |
| --- | --- | --- |
| Electron | MIT; the parts of Chromium are listed in `LICENSES.chromium.html` | <https://github.com/electron/electron> |
| Rive for the web | MIT | <https://github.com/rive-app/rive-wasm> |
| MediaPipe Tasks Vision, and its models for faces, people and bodies | Apache 2.0 | <https://github.com/google-ai-edge/mediapipe> |
| ffmpeg-static, the package around FFmpeg | GPL 3.0 or later | <https://github.com/eugeneware/ffmpeg-static> |
| ffprobe-static, the package around ffprobe | MIT | <https://github.com/joshwnj/ffprobe-static> |

The voice is the one built into Windows. The fonts are those of Windows.
