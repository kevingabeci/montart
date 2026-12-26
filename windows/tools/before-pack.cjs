// Runs before the app is packed: the Windows programs and the models must be there, and be what they say.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

/** A 64-bit Windows program, by its own header. */
function isWindowsProgram(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const b = Buffer.alloc(4096)
    const n = fs.readSync(fd, b, 0, 4096, 0), at = n > 64 && b.toString('latin1', 0, 2) === 'MZ' ? b.readUInt32LE(60) : 0
    return at > 0 && at + 6 <= n && b.toString('latin1', at, at + 4) === 'PE\0\0' && b.readUInt16LE(at + 4) === 0x8664
  } catch { return false } finally { if (fd !== undefined) fs.closeSync(fd) }
}
exports.isWindowsProgram = isWindowsProgram
exports.default = async context => {
  if (context.electronPlatformName !== 'win32') throw new Error('This is the Windows app; build it with: npm run dist')
  const root = path.join(__dirname, '..'), home = path.join(root, 'node_modules', 'ffmpeg-static'), ffmpeg = path.join(home, 'ffmpeg.exe'), ffprobe = path.join(root, 'node_modules', 'ffprobe-static', 'bin', 'win32', 'x64', 'ffprobe.exe')
  // npm fetches ffmpeg for the computer it runs on. On a Mac the package's own installer is asked for the Windows one as well.
  if (!fs.existsSync(ffmpeg)) execFileSync(process.execPath, [path.join(home, 'install.js')], { cwd: home, stdio: 'inherit', env: { ...process.env, npm_config_platform: 'win32', npm_config_arch: 'x64' } })
  for (const f of [ffmpeg, ffprobe]) if (!isWindowsProgram(f)) throw new Error(`${path.relative(root, f)} is not a 64-bit Windows program. Delete it and run npm ci again.`)
  execFileSync(process.execPath, [path.join(root, 'tools', 'fetch-models.js')], { cwd: root, stdio: 'inherit' })
}
