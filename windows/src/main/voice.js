// The free built-in voice: Windows' own speech, on this PC only. The words go to it over stdin, never in a command line.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EditError } from '../core/edl.js'
import { Cancelled, run } from './ffmpeg.js'
import { samples } from './media.js'

export const LIMIT = 60_000
// Gathers which word is said when. Windows tells it on other threads, which only compiled code may answer; where a PC
// does not allow that, the words are spread over the sound by their length instead.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$in = [Console]::In.ReadToEnd().Trim().Split([char]10)
$utf8 = New-Object System.Text.UTF8Encoding($false)
$text = $utf8.GetString([Convert]::FromBase64String($in[0].Trim()))
$wav = $utf8.GetString([Convert]::FromBase64String($in[1].Trim()))
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$all = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo })
$pick = $null
foreach ($n in @('*Aria*','*Jenny*','*Zira*','*Hazel*','*David*')) { if (-not $pick) { $pick = $all | Where-Object { $_.Culture.Name -like 'en*' -and $_.Name -like $n } | Select-Object -First 1 } }
if (-not $pick) { $pick = $all | Where-Object { $_.Culture.Name -like 'en*' } | Select-Object -First 1 }
if (-not $pick) { $pick = $all | Select-Object -First 1 }
if (-not $pick) { [Console]::Error.Write('novoice'); exit 3 }
$s.SelectVoice($pick.Name)
$marks = '[]'
$box = $null
try {
  Add-Type -ReferencedAssemblies System.Speech -TypeDefinition @'
using System; using System.Text; using System.Threading; using System.Speech.Synthesis;
public class MontartVoice {
  StringBuilder b = new StringBuilder(); ManualResetEvent done = new ManualResetEvent(false); public string Wrong = null;
  public string Speak(SpeechSynthesizer s, string text) {
    s.SpeakProgress += delegate(object o, SpeakProgressEventArgs e) { lock (b) { b.Append(b.Length == 0 ? "" : ",").Append("[").Append((long)e.AudioPosition.TotalMilliseconds).Append(",").Append(e.CharacterPosition).Append(",").Append(e.CharacterCount).Append("]"); } };
    s.SpeakCompleted += delegate(object o, SpeakCompletedEventArgs e) { if (e.Error != null) Wrong = e.Error.Message; done.Set(); };
    s.SpeakAsync(text); done.WaitOne(); Thread.Sleep(80);
    lock (b) { return "[" + b.ToString() + "]"; }
  }
}
'@
  $box = New-Object MontartVoice
} catch { $box = $null }
$s.SetOutputToWaveFile($wav)
if ($box) { $marks = $box.Speak($s, $text); if ($box.Wrong) { [Console]::Error.Write($box.Wrong); exit 4 } } else { $s.Speak($text) }
$s.SetOutputToNull()
$s.Dispose()
[Console]::Out.Write($marks)
`
export const powershell = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
export const encoded = script => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]

/** `marks` are [seconds, first letter, how many letters]. The full stop or comma that follows goes along with its word. */
export function wordsFrom(text, marks, length) {
  const at = marks.filter(([t, from, n]) => t <= length && from >= 0 && from + n <= text.length).sort((a, b) => a[0] - b[0]), out = []
  at.forEach(([t, from, n], i) => {
    let end = from + n
    while (end < text.length && '.,!?;:'.includes(text[end])) end++
    const next = at[i + 1]?.[0] ?? length, word = text.slice(from, end).trim()
    if (word) out.push({ s: t, e: Math.max(t + 0.05, Math.min(next, t + 1.2)), t: word })
  })
  return out
}
/** When nothing said which word is when: spread over the sound by how long they are. */
export function spread(text, length) {
  const list = [...text.matchAll(/\S+/g)], all = list.reduce((n, m) => n + m[0].length + 1, 0); let at = 0
  return list.map(m => { const s = at / all * length; at += m[0].length + 1; return [s, m.index, m[0].length] })
}

export class Voice {
  constructor({ program = powershell(), platform = process.platform, temp = os.tmpdir() } = {}) { this.program = program; this.platform = platform; this.temp = temp }
  async speak(text, { signal } = {}) {
    if (!text.trim()) return { samples: new Float32Array(), words: [] }
    if (text.length > 20_000) throw new EditError('that is too long to say at once')
    if (this.platform !== 'win32') throw new EditError("the PC's voice works on Windows only")
    const wav = path.join(this.temp, `montart-voice-${crypto.randomUUID()}.wav`)
    // A voice that never answers must not hold up the film for ever.
    const late = AbortSignal.timeout(LIMIT), stop = signal ? AbortSignal.any([signal, late]) : late
    try {
      const b64 = s => Buffer.from(s, 'utf8').toString('base64')
      let r
      try { r = await run(this.program, encoded(SCRIPT), { input: `${b64(text)}\n${b64(wav)}\n`, signal: stop }) } catch (e) { if (late.aborted) throw new EditError("the PC's voice did not answer"); throw e }
      if (r.code === 3) throw new EditError('this PC has no voice installed. Add one in Windows Settings, Time and Language, Speech')
      if (r.code !== 0) { const e = new EditError("the PC's voice could not speak"); e.detail = r.said; throw e }
      const s = await samples(wav, { channels: 1, signal }), length = s.length / 48000
      let marks = []; try { marks = JSON.parse(r.out.toString('utf8').trim() || '[]').map(([ms, a, n]) => [ms / 1000, a, n]) } catch {}
      return { samples: s, words: wordsFrom(text, marks.length ? marks : spread(text, length), length) }
    } finally { fs.rmSync(wav, { force: true }) }
  }
}
export { Cancelled }
