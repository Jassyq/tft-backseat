// Takes the landing-page screenshots from a built copy of the app, using headless Chrome over the
// DevTools protocol (no extra dependencies, Node 22+).
//   npm run build && npm run preview &        # serves http://localhost:4173/tft-backseat/app/
//   node scripts/screenshots.mjs [appUrl] [outDir]
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const URL_ = process.argv[2] ?? 'http://localhost:4173/tft-backseat/app/'
const OUT = process.argv[3] ?? '../docs/screenshots'
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const PORT = 9333
const KEY = 'tft-backseat-state-v1'

const base = { stage: '2-1', level: 4, xp: 0, gold: 0, hp: 100, streak: 0, units: [], components: [], items: [], augments: [], offered: [], contested: [], seenElsewhere: {}, unlocked: [], mode: 'top4' }
const unit = (id, star = 1) => ({ id: `DA_${id}19`, star, items: [] })
// The worked example from the landing page: stage 4-2, level 8, a Vayne reroll-ish board.
const midgame = {
  ...base, stage: '4-2', level: 8, xp: 12, gold: 40, hp: 60, streak: 2,
  units: [unit('Gnar', 2), unit('Olaf'), unit('Braum'), unit('Draven', 2), unit('Vayne'), unit('Yorick'), unit('Zac', 2)],
  components: ['DA_Component_BFSword', 'DA_Component_RecurveBow'],
}
// Following Slayer Viego while the board is Vayne: the pivot shows after the second update (load, then next round).
const pivoting = {
  ...midgame, stage: '4-2', gold: 40, hp: 70, streak: 0, plan: 'slayer_viego', augments: ['DA_AdvancedLoan'],
  units: [unit('Vayne', 2), unit('Draven', 2), unit('Gnar', 2), unit('Olaf'), unit('Braum')], components: [],
}
const early = { ...base, stage: '2-1', level: 4, gold: 8, offered: ['DA_AllThatShimmers', 'DA_AdvancedLoan', 'DA_19_MosherCrown'] }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const profile = mkdtempSync(join(tmpdir(), 'tft-shot-'))
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' })

async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === 'page')
      if (page) return page.webSocketDebuggerUrl
    } catch {}
    await sleep(200)
  }
  throw new Error('Chrome did not start')
}

const ws = new WebSocket(await target())
await new Promise((r) => (ws.onopen = r))
let id = 0
const pending = new Map()
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.id && pending.has(d.id)) {
    pending.get(d.id)(d)
    pending.delete(d.id)
  }
}
const send = (method, params = {}) => new Promise((res, rej) => {
  const n = ++id
  pending.set(n, (d) => (d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result)))
  ws.send(JSON.stringify({ id: n, method, params }))
})
const run = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value

async function load(state) {
  await send('Page.navigate', { url: URL_ })
  await sleep(600)
  await run(`localStorage.setItem(${JSON.stringify(KEY)}, ${JSON.stringify(JSON.stringify(state))})`)
  await send('Page.navigate', { url: URL_ })
  await sleep(900)
}
async function shot(name, { height = 300 } = {}) {
  await send('Emulation.setDeviceMetricsOverride', { width: 480, height, deviceScaleFactor: 2, mobile: false })
  await sleep(200)
  const h = Math.ceil(await run('document.documentElement.scrollHeight'))
  await send('Emulation.setDeviceMetricsOverride', { width: 480, height: h, deviceScaleFactor: 2, mobile: false })
  await sleep(200)
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  mkdirSync(OUT, { recursive: true })
  writeFileSync(join(OUT, name), Buffer.from(data, 'base64'))
  console.log('wrote', name, `${480 * 2}x${h * 2}`)
}

await send('Page.enable')
await send('Runtime.enable')

await load(base)
await shot('empty.png')

await load(midgame)
await shot('plan.png')
await run(`document.querySelector('.headline').click()`)
await sleep(300)
await shot('why.png')

await load({ ...midgame, level: 8, mode: 'first' })
await shot('goal-first.png')

await load(early)
await run(`[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Augments')).click()`)
await sleep(300)
await shot('augments.png')

await load(pivoting)
await run(`document.querySelector('button[aria-label="Next round"]').click()`)
await sleep(300)
await shot('pivot.png')

ws.close()
chrome.kill()
