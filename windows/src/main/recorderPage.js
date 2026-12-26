// Runs in the recording window: takes the picture and sound Windows gives and passes them on piece by piece.
const api = window.recorder, button = document.getElementById('stop'), time = document.getElementById('time')
let tapes = [], streams = [], ended = false
button.onclick = () => api.say('stop')
api.on((what, value) => { if (what === 'time') time.textContent = value })

const trouble = (e, thing) => {
  if (e.name === 'NotAllowedError') return new Error(`Montart may not use the ${thing}. Allow it in Windows Settings, Privacy and Security.`)
  if (e.name === 'NotReadableError' || e.name === 'AbortError') return new Error(`the ${thing} is in use`)
  return e
}
/** Without such a device the recording goes on without it, as on the Mac. */
async function device(want, thing) {
  try { const s = await navigator.mediaDevices.getUserMedia(want); streams.push(s); return s } catch (e) { if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') return null; throw trouble(e, thing) }
}
function tape(name, tracks, type, bits) {
  const kind = type.find(t => MediaRecorder.isTypeSupported(t))
  if (!kind) throw new Error('the recording cannot be written')
  const r = new MediaRecorder(new MediaStream(tracks), { mimeType: kind, ...bits })
  let chain = Promise.resolve()
  r.ondataavailable = e => { if (e.data.size) chain = chain.then(async () => api.say('part', { name, data: await e.data.arrayBuffer() })).catch(() => window.finish()) }
  const done = new Promise(resolve => { r.onstop = () => resolve() }).then(() => chain)
  r.onerror = () => window.finish()
  return { r, done }
}
const FILM = ['video/webm;codecs=h264', 'video/webm;codecs=vp8', 'video/webm'], SOUND = ['audio/webm;codecs=opus', 'audio/webm']
const wide = (w, h) => Math.max(8e6, Math.min(8e7, w * h * 30 * 0.2))

window.begin = async o => {
  try {
    const mic = o.microphone ? await device({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }, 'microphone') : null
    const face = o.camera ? await device({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } }, 'camera') : null
    const film = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 }, width: { max: 3840 }, height: { max: 3840 } }, audio: !!o.macSound })
    streams.push(film)
    const [picture] = film.getVideoTracks(), size = picture.getSettings()
    picture.contentHint = 'detail'
    picture.addEventListener('ended', () => window.finish())
    tapes.push(tape('screen', [picture, ...(mic?.getAudioTracks() ?? [])], FILM, { videoBitsPerSecond: wide(size.width ?? 1920, size.height ?? 1080), audioBitsPerSecond: 192000 }))
    if (face) tapes.push(tape('camera', face.getVideoTracks(), FILM, { videoBitsPerSecond: 8e6 }))
    const system = film.getAudioTracks()
    if (system.length) tapes.push(tape('mac', system, SOUND, { audioBitsPerSecond: 192000 }))
    const running = Promise.all(tapes.map(t => new Promise(go => { t.r.onstart = go })))
    for (const t of tapes) t.r.start(1000)
    await Promise.race([running, new Promise((_, no) => setTimeout(() => no(new Error('the screen sent no picture')), 10000))])
    return { tapes: tapes.length }
  } catch (e) { for (const s of streams) for (const t of s.getTracks()) t.stop(); return { error: trouble(e, 'screen').message } }
}
/** Ends every tape and answers when their last pieces are on the disk. */
window.finish = async () => {
  if (ended) return
  ended = true
  for (const t of tapes) if (t.r.state !== 'inactive') t.r.stop()
  await Promise.race([Promise.all(tapes.map(t => t.done)), new Promise(go => setTimeout(go, 15000))])
  for (const s of streams) for (const t of s.getTracks()) t.stop()
  await api.say('ended')
}
