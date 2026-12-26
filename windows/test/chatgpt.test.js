// The sign-in against a stand-in for OpenAI, and the talk against a stand-in for Codex. Nothing here goes online.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { assemble } from '../src/main/account.js'
import { ChatGPTLogin, SignedOut } from '../src/main/chatgpt.js'

let dir
beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'mt-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) })
const sleep = ms => new Promise(ok => setTimeout(ok, ms))

class OpenAI {
  asked = []; nonce = ''; renew = [200, '{"access_token":"a2","refresh_token":"r2","expires_in":3600}']; life = 3600
  answer = async (url, o = {}) => {
    const p = new URL(url).pathname
    if (p.endsWith('/models')) return { text: '{"models":[{"slug":"hidden","visibility":"hide"},{"slug":"best","visibility":"list"}]}', status: o.headers.Authorization === 'Bearer a1' ? 200 : 401 }
    if (p.includes('openid-configuration')) return { text: '{"revocation_endpoint":"https://auth.openai.com/revoke"}', status: 200 }
    const f = Object.fromEntries(new URLSearchParams(o.body))
    this.asked.push(f)
    if (p === '/revoke') return { text: '', status: 200 }
    if (f.grant_type === 'refresh_token') return { text: this.renew[1], status: this.renew[0] }
    const who = ChatGPTLogin.code(JSON.stringify({ iss: 'https://auth.openai.com', aud: 'app1', nonce: this.nonce, exp: 4102444800, email: 'someone@example.com' }))
    return { text: JSON.stringify({ access_token: 'a1', refresh_token: 'r1', id_token: `x.${who}.y`, expires_in: this.life, scope: 'openid chatgpt.tokens.use.direct' }), status: 200 }
  }
}
// Turns the letters round, so that a test can see that nothing is kept in the open.
const seal = { shut: t => Buffer.from([...Buffer.from(t)].reverse()), open: b => Buffer.from([...b].reverse()).toString('utf8') }
const login = (o, more = {}) => new ChatGPTLogin(path.join(dir, 'ChatGPT'), { fetch: (u, x) => o.answer(u, x), ...more })
/// The person's browser: reads what it was asked, then comes back to the address it was given.
const browse = (o, { wrongNonce = false, client = 'app1', check = () => {} } = {}) => async u => {
  const q = Object.fromEntries(new URL(u).searchParams)
  check(q)
  o.nonce = wrongNonce ? 'other' : q.nonce
  ;(async () => {
    // Someone else knocking first must change nothing.
    await fetch(`${q.redirect_uri}?code=evil&state=guess`).catch(() => {})
    await fetch(`${q.redirect_uri}?code=c1&state=${q.state}${client ? `&client_id=${client}` : ''}`).catch(() => {})
  })()
}

test('signing in once, renewing and signing out', async () => {
  const o = new OpenAI(), l = login(o)
  assert.equal(l.signedIn, false)
  let first
  await l.signIn(browse(o, { check: q => { first = q } }))
  assert.equal(first.client_id, 'dynamic_agent_client'); assert.equal(first.agent_name_hint, 'Montart'); assert.equal(first.code_challenge_method, 'S256')
  assert.ok(first.redirect_uri.startsWith('http://127.0.0.1:')); assert.ok(first.ext_agent_host_id.startsWith('urn:uuid:'))
  assert.equal(o.asked.length, 1, 'the wrong knock was not exchanged')
  assert.equal(o.asked[0].code, 'c1'); assert.equal(o.asked[0].client_id, 'app1'); assert.equal(o.asked[0].redirect_uri, first.redirect_uri)
  assert.equal(l.email, 'someone@example.com'); assert.equal(l.turn, 1)
  if (process.platform !== 'win32') assert.equal(statSync(path.join(dir, 'ChatGPT/login.json')).mode & 0o777, 0o600)
  assert.equal(await l.token(), 'a1')
  assert.equal(await l.model('a1'), 'best')
  // Signed in again it uses the name it was given, and an answer for another app is refused.
  await l.signIn(browse(o, { client: null, check: q => { assert.equal(q.client_id, 'app1'); assert.equal(q.agent_name_hint, undefined) } }))
  assert.equal(l.turn, 2)
  await assert.rejects(l.signIn(browse(o, { client: 'app2' })), /another app/)
  await assert.rejects(l.signIn(browse(o, { wrongNonce: true })), /could not be checked/)
  // Nearly over: many ask at once, one renewal is made, and the new one is kept.
  o.life = 60
  await l.signIn(browse(o))
  o.asked = []
  assert.deepEqual([...new Set(await Promise.all(Array.from({ length: 8 }, () => l.token())))], ['a2']); assert.equal(o.asked.length, 1)
  assert.equal(await login(o).token(), 'a2', 'read back from the file')
  assert.equal(await l.signOut(), true); assert.equal(o.asked.at(-1).token, 'r2'); assert.equal(l.signedIn, false); assert.equal(login(o).signedIn, false); assert.equal(l.client, 'app1')
})
test('signing out during a renewal sticks', async () => {
  const o = new OpenAI(), l = login(o)
  o.life = 60
  await l.signIn(browse(o))
  l.fetch = async (u, x) => { if (u.endsWith('/token')) await sleep(300); return o.answer(u, x) }
  const t = l.token().catch(() => {})
  await sleep(100)
  const done = await l.signOut()
  await t
  assert.equal(done, true); assert.equal(o.asked.at(-1).token, 'r2', 'the renewed one is the one ended')
  assert.equal(l.signedIn, false); assert.equal(login(o).signedIn, false)
})
test('an ended sign-in asks again but a failed request does not', async () => {
  const o = new OpenAI(), l = login(o)
  o.life = 60
  await l.signIn(browse(o))
  o.renew = [503, '']
  await assert.rejects(l.token(), e => !(e instanceof SignedOut))
  assert.equal(l.signedIn, true)
  o.renew = [400, '{"error":"refresh_token_expired"}']
  await assert.rejects(l.token(), SignedOut)
  assert.equal(l.signedIn, false)
})
test('the sign-in is sealed on disk and can be stopped', async () => {
  const o = new OpenAI(), l = login(o, { seal })
  await l.signIn(browse(o))
  const kept = readFileSync(path.join(dir, 'ChatGPT/login.json'), 'utf8')
  assert.ok(!kept.includes('r1') || !kept.includes('refresh_token')); assert.deepEqual(Object.keys(JSON.parse(kept)), ['sealed'])
  assert.equal(login(o, { seal }).email, 'someone@example.com')
  assert.equal(login(o).signedIn, false)
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 50)
  await assert.rejects(l.signIn(async () => {}, stop.signal))
})

const THREAD = '0199a213-81c0-7800-8aa1-bbab2a035a53'
/// A program that answers as Codex does, and writes down what it was started with and sent.
function codex(turn) {
  const f = path.join(dir, 'codex.mjs')
  writeFileSync(f, `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const put = o => process.stdout.write(JSON.stringify(o) + '\\n')
appendFileSync(${JSON.stringify(path.join(dir, 'args'))}, JSON.stringify(process.argv.slice(2)) + '\\n')
createInterface({ input: process.stdin }).on('line', l => {
  appendFileSync(${JSON.stringify(path.join(dir, 'sent'))}, l + '\\n')
  const j = JSON.parse(l), thread = { id: ${JSON.stringify(THREAD)} }
  if (j.method === 'initialize') put({ id: j.id, result: {} })
  if (j.method === 'thread/start') put({ id: j.id, result: { thread } })
  if (j.method === 'thread/resume') put(j.params.threadId === thread.id ? { id: j.id, result: { thread } } : { id: j.id, error: { message: 'no thread' } })
  if (j.method === 'turn/start') { put({ id: j.id, result: { turn: { id: 't' } } }); put({ id: 'q1', method: 'item/commandExecution/requestApproval', params: {} }); ${turn} }
})`)
  return f
}
const note = (method, rest) => `put(${JSON.stringify({ method, params: { threadId: THREAD, ...rest } })})`
function parts(script, key = () => 'k') {
  const p = assemble(path.join(dir, 'lib'))
  p.accounts.now.launch = async () => ({ path: process.execPath, args: [script], model: 'best', key: key(), env: {}, settings: [] })
  p.agent.open('film-1')
  return p
}
async function ask(a, t) {
  a.ask(t, '[Here]\n')
  for (let i = 0; i < 500 && a.busy; i++) await sleep(20)
  assert.equal(a.busy, false)
}
const read = n => readFileSync(path.join(dir, n), 'utf8')

test('a talk with Codex', async () => {
  const script = codex([note('item/agentMessage/delta', { delta: 'Do' }), note('item/completed', { item: { type: 'agentMessage', text: 'Done.' } }), note('turn/completed', { turn: { status: 'completed' } })].join(';'))
  let key = 'k1'
  const p = parts(script, () => key), a = p.agent
  await ask(a, 'Make it')
  assert.deepEqual(a.lines.map(l => l.text), ['Make it', 'Done.']); assert.equal(a.lines.at(-1).kind, 'helper')
  await ask(a, 'More')
  let args = read('args').trim().split('\n')
  assert.equal(args.length, 1, 'one program for the whole talk')
  const given = JSON.parse(args[0])
  for (const s of ['features.shell_tool=false', 'web_search="disabled"', 'features.unified_exec=false', 'project_doc_max_bytes=0', 'mcp_servers.montart.required=true']) assert.ok(given.includes(s), s)
  assert.ok(given.some(s => s.startsWith('mcp_servers.montart.command='))); assert.ok(given.includes('mcp_servers.montart.env={ELECTRON_RUN_AS_NODE="1"}'))
  const start = read('sent').split('\n').filter(Boolean).map(l => JSON.parse(l)).find(j => j.method === 'thread/start')
  assert.equal(start.params.sandbox, 'read-only'); assert.equal(start.params.approvalPolicy, 'never'); assert.ok(start.params.baseInstructions.startsWith('You are Montazhier'))
  assert.ok(read('sent').includes('"id":"q1","error"'), 'leave to run a command is refused')
  // A renewed sign-in starts Codex again and the talk goes on.
  key = 'k2'
  await ask(a, 'And more')
  args = read('args').trim().split('\n')
  assert.equal(args.length, 2); assert.ok(read('sent').includes('thread/resume')); assert.equal(a.lines.at(-1).text, 'Done.')
  p.shut()
  const kept = JSON.parse(read('lib/Chats/film-1.json'))
  assert.equal(kept.assistant, 'chatgpt'); assert.equal(kept.session, THREAD); assert.equal(kept.lines[1].kind, 'claude')
  // The same film opened again shows the same chat; another film shows its own.
  const again = assemble(path.join(dir, 'lib'))
  again.agent.open('film-1'); assert.equal(again.agent.lines.length, 6); assert.equal(again.agent.lines[1].kind, 'helper')
  again.agent.open('film-2'); assert.equal(again.agent.lines.length, 0)
  assert.throws(() => again.agent.open('../style'))
})
test('troubles are said plainly', async () => {
  const p = parts(codex(note('turn/completed', { turn: { status: 'failed', error: { message: 'x', codexErrorInfo: 'usageLimitExceeded' } } }))), a = p.agent
  await ask(a, 'Go')
  assert.equal(a.lines.at(-1).kind, 'trouble'); assert.match(a.lines.at(-1).text, /reached its limit/)
  a.quit()
  codex('process.exit(3)')
  await ask(a, 'Go')
  assert.equal(a.lines.at(-1).kind, 'trouble'); assert.match(a.lines.at(-1).text, /stopped/)
  p.shut()
})
test('without a sign-in the helper says what to do', async () => {
  const p = assemble(path.join(dir, 'lib'))
  p.agent.open('f')
  await ask(p.agent, 'Hello')
  assert.equal(p.agent.lines.at(-1).kind, 'trouble'); assert.match(p.agent.lines.at(-1).text, /Codex is not on this PC|Connect ChatGPT under Accounts/)
  p.shut()
})
