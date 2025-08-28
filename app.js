// app.js
import 'dotenv/config'
import express from 'express'
import axios from 'axios'
import { CookieJar } from 'tough-cookie'
import { wrapper } from 'axios-cookiejar-support'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exec } from 'node:child_process'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const BASE = 'https://leekwars.com'
const PORT = process.env.PORT || 3000

// -------------------------------------------------------
// Utilities
// -------------------------------------------------------
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

function now() {
  return new Date().toLocaleTimeString()
}

function pickLowestTalent(list, field = 'talent') {
  if (!list?.length) return null
  return list.reduce((b, x) => (b && b[field] <= x[field] ? b : x))
}

function extractOpponents(payload) {
  return payload?.opponents ?? payload?.enemies ?? []
}

function extractFightsLeft(payload) {
  const v = payload?.fights ?? payload?.remaining ?? payload?.solo_fights ?? payload?.farmer_fights
  if (typeof v === 'number') return v
  return extractOpponents(payload).length ? 1 : 0
}

// -------------------------------------------------------
// Core bot runner (scoped per request)
// -------------------------------------------------------
function makeClient() {
  const jar = new CookieJar()
  const http = wrapper(axios.create({
    baseURL: BASE,
    withCredentials: true,
    jar
  }))

  async function getCookieValue(key) {
    const cookies = await jar.getCookies(BASE)
    const c = cookies.find(x => x.key === key)
    return c?.value || null
  }

  async function getBearer() {
    const h = http.defaults.headers.common.Authorization || ''
    if (h.startsWith('Bearer ')) return h.slice(7)
    const cookieToken = await getCookieValue('token')
    return cookieToken || null
  }

  async function ensureBearerHeader() {
    const bearer = await getBearer()
    if (bearer && !http.defaults.headers.common.Authorization) {
      http.defaults.headers.common.Authorization = `Bearer ${bearer}`
    }
    return bearer
  }

  async function login(login, password) {
    const { data } = await http.post('/api/farmer/login', {
      login,
      password,
      keep_connected: true
    })
    if (!data?.farmer) {
      const msg = data?.error || data?.message || 'no farmer object returned'
      throw new Error(`Login failed: ${msg}`)
    }
    if (data.token) http.defaults.headers.common.Authorization = `Bearer ${data.token}`
    return { farmer: data.farmer, token: data.token }
  }

  async function getGarden() {
    const { data } = await http.get('/api/garden/get')
    if (!data?.garden) throw new Error(`Garden.get failed`)
    return data.garden
  }

  async function getLeekOpponents(leekId) {
    await ensureBearerHeader()
    try {
      const { data } = await http.get(`/api/garden/get-leek-opponents/${leekId}`)
      if (!data) throw new Error('empty payload')
      return data
    } catch (e) {
      const bearer = await getBearer()
      const url = bearer
        ? `/api/garden/get-leek-opponents/${leekId}?token=${encodeURIComponent(bearer)}`
        : `/api/garden/get-leek-opponents/${leekId}`
      const { data } = await http.get(url)
      if (!data) throw new Error('empty payload')
      return data
    }
  }

  async function getFarmerOpponents() {
    await ensureBearerHeader()
    try {
      const { data } = await http.get('/api/garden/get-farmer-opponents')
      if (!data) throw new Error('empty payload')
      return data
    } catch (e) {
      const bearer = await getBearer()
      const url = bearer
        ? `/api/garden/get-farmer-opponents?token=${encodeURIComponent(bearer)}`
        : `/api/garden/get-farmer-opponents`
      const { data } = await http.get(url)
      if (!data) throw new Error('empty payload')
      return data
    }
  }

  async function startSoloFight(leekId, targetId) {
    await ensureBearerHeader()
    const { data } = await http.post('/api/garden/start-solo-fight', {
      leek_id: leekId,
      target_id: targetId
    })
    return data
  }

  async function startFarmerFight(leekIds, targetFarmerId) {
    await ensureBearerHeader()
    try {
      const { data } = await http.post('/api/garden/start-farmer-fight', {
        leeks: Array.isArray(leekIds) ? leekIds : [leekIds],
        target_id: targetFarmerId
      })
      return data
    } catch {
      const { data } = await http.post('/api/garden/start-farmer-fight', {
        leek_id: Array.isArray(leekIds) ? leekIds[0] : leekIds,
        target_id: targetFarmerId
      })
      return data
    }
  }

  return {
    http,
    login,
    getGarden,
    getLeekOpponents,
    getFarmerOpponents,
    startSoloFight,
    startFarmerFight,
  }
}

// -------------------------------------------------------
// Job control (Stop button support)
// -------------------------------------------------------
let currentSSE = null
let currentJob = null  // { canceled: boolean, send: fn }

function makeJob(send) {
  return { canceled: false, send }
}

function shouldStop(job) {
  return !!job?.canceled
}

function log(job, line) {
  if (job?.send) job.send(`[${now()}] ${line}`)
}

function debug(job, obj) {
  if (job?.send) job.send(`DEBUG: ${JSON.stringify(obj)}`)
}

async function runBot(job, { login, password, soloPerLeek, farmerTotal, sleepMs, mode }) {
  const { login: doLogin, getGarden, getLeekOpponents, getFarmerOpponents, startSoloFight, startFarmerFight } = makeClient()

  log(job, 'Logging in…')
  const { farmer } = await doLogin(login, password)
  if (shouldStop(job)) return log(job, 'Stopped.')

  log(job, `Logged in as ${farmer.name} (id=${farmer.id})`)
  try { await getGarden() } catch {}

  const leeks = Object.values(farmer?.leeks || {}).map(l => ({ id: l.id, name: l.name, talent: l.talent }))
  log(job, `Found ${leeks.length} leeks: ${leeks.map(l => `${l.name}(${l.id})`).join(', ')}`)

  const doSolo = mode === 'solo' || mode === 'both'
  const doFarmer = mode === 'farmer' || mode === 'both'

  // --- SOLO ---
  if (doSolo) {
    for (const leek of leeks) {
      if (shouldStop(job)) return log(job, 'Stopped.')
      let launched = 0
      log(job, `\n=== SOLO: ${leek.name} (${leek.id}) ===`)
      while (launched < soloPerLeek) {
        if (shouldStop(job)) return log(job, 'Stopped.')
        const opp = await getLeekOpponents(leek.id)
        const enemies = extractOpponents(opp)
        const fightsLeft = extractFightsLeft(opp)

        if (!fightsLeft) { log(job, 'No solo fights left.'); break }
        if (!enemies.length) { log(job, 'No available solo enemies.'); break }

        const enemy = pickLowestTalent(enemies, 'talent')
        log(job, `Starting solo fight ${launched + 1}/${soloPerLeek} vs ${enemy.name} (id=${enemy.id}, talent=${enemy.talent})`)

        const res = await startSoloFight(leek.id, enemy.id)
        if (!res?.fight && res?.error) {
          log(job, `Solo fight failed: ${res.error || res.message}`)
          if (/token|cooldown|limit|fights|unauthor/i.test(`${res.error} ${res.message}`)) break
          await sleep(sleepMs)
          continue
        }
        log(job, `Solo fight started! fightId=${res.fight ?? res.fight_id ?? res.id ?? 'unknown'}`)
        launched++
        await sleep(sleepMs)
      }
    }
  }

  // --- FARMER ---
  if (doFarmer) {
    if (shouldStop(job)) return log(job, 'Stopped.')
    const myIds = leeks.map(l => l.id)
    let launched = 0
    log(job, `\n=== FARMER: using leeks ${myIds.join(', ')} ===`)
    while (launched < farmerTotal) {
      if (shouldStop(job)) return log(job, 'Stopped.')
      const opp = await getFarmerOpponents()
      const enemies = extractOpponents(opp)
      const fightsLeft = extractFightsLeft(opp)

      if (!fightsLeft) { log(job, 'No farmer fights left today.'); break }
      if (!enemies.length) { log(job, 'No farmer opponents available.'); break }

      const target = pickLowestTalent(enemies, 'talent')
      log(job, `Starting farmer fight ${launched + 1}/${farmerTotal} vs farmer ${target.name} (id=${target.id}, talent=${target.talent})`)

      const res = await startFarmerFight(myIds, target.id)
      if (!res?.fight && res?.error) {
        log(job, `Farmer fight failed: ${res.error || res.message}`)
        if (/token|cooldown|limit|fights|unauthor/i.test(`${res.error} ${res.message}`)) break
        await sleep(sleepMs)
        continue
      }
      log(job, `Farmer fight started! fightId=${res.fight ?? res.fight_id ?? res.id ?? 'unknown'}`)
      launched++
      await sleep(sleepMs)
    }
  }

  log(job, '\nDone.')
}

// -------------------------------------------------------
// Web server
// -------------------------------------------------------
const app = express()
app.use(express.json())

// Home UI
app.get('/', (_req, res) => {
  res.type('html').send(`
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Leek Wars Auto Fight UI</title>
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-gray-50 min-h-screen">
  <div class="max-w-3xl mx-auto p-6">
    <h1 class="text-2xl font-bold mb-4">Leek Wars Auto Fight Dashboard</h1>
    <div class="grid gap-4">
      <div class="bg-white rounded-2xl shadow p-4">
        <div class="grid md:grid-cols-2 gap-4">
          <label class="block">
            <span class="text-sm text-gray-700">Login</span>
            <input id="login" class="mt-1 w-full rounded-xl border p-2" placeholder="your_login" />
          </label>
          <label class="block">
            <span class="text-sm text-gray-700">Password</span>
            <input id="password" type="password" class="mt-1 w-full rounded-xl border p-2" placeholder="your_password" />
          </label>
          <label class="block">
            <span class="text-sm text-gray-700">Solo fights per leek</span>
            <input id="solo" type="number" class="mt-1 w-full rounded-xl border p-2" value="10" />
          </label>
          <label class="block">
            <span class="text-sm text-gray-700">Farmer fights total</span>
            <input id="farmer" type="number" class="mt-1 w-full rounded-xl border p-2" value="5" />
          </label>
          <label class="block">
            <span class="text-sm text-gray-700">Delay between calls (ms)</span>
            <input id="sleep" type="number" class="mt-1 w-full rounded-xl border p-2" value="1500" />
          </label>
          <label class="block">
            <span class="text-sm text-gray-700">Mode</span>
            <select id="mode" class="mt-1 w-full rounded-xl border p-2">
              <option value="both">Both</option>
              <option value="solo">Solo only</option>
              <option value="farmer">Farmer only</option>
            </select>
          </label>
        </div>
        <div class="flex gap-3 mt-4">
          <button id="runBtn" class="px-4 py-2 rounded-xl bg-black text-white">Run</button>
          <button id="stopBtn" class="px-4 py-2 rounded-xl bg-red-600 text-white">Stop</button>
          <button id="clearBtn" class="px-4 py-2 rounded-xl border">Clear Logs</button>
        </div>
      </div>

      <div class="bg-white rounded-2xl shadow p-4">
        <div class="flex items-center justify-between mb-2">
          <h2 class="font-semibold">Logs</h2>
          <span id="status" class="text-xs px-2 py-1 rounded-full bg-gray-100">idle</span>
        </div>
        <pre id="log" class="h-96 overflow-auto bg-gray-950 text-gray-100 p-3 rounded-xl text-sm"></pre>
      </div>
    </div>
  </div>

  <script>
    const $ = (id) => document.getElementById(id)
    let es

    function append(line) {
      const el = $('log')
      el.textContent += line + '\\n'
      el.scrollTop = el.scrollHeight
    }

    function setStatus(s) {
      $('status').textContent = s
    }

    $('clearBtn').addEventListener('click', () => $('log').textContent = '')

    $('runBtn').addEventListener('click', async () => {
      if (es) { es.close(); es = null }

      const payload = {
        login: $('login').value || '',
        password: $('password').value || '',
        soloPerLeek: parseInt($('solo').value || '10', 10),
        farmerTotal: parseInt($('farmer').value || '5', 10),
        sleepMs: parseInt($('sleep').value || '1500', 10),
        mode: $('mode').value || 'both'
      }

      // Start SSE first (so we don't miss early logs)
      const qp = new URLSearchParams({ _t: Date.now() })
      es = new EventSource('/api/run/stream?' + qp.toString())
      setStatus('running')
      append('--- run started ---')

      es.onmessage = (e) => {
        if (e.data === '__END__') {
          setStatus('idle')
          append('--- run finished ---')
          es.close(); es = null
          return
        }
        append(e.data)
      }
      es.onerror = () => {
        setStatus('error')
        append('SSE error (check server)')
        es.close(); es = null
      }

      // Kick off the run
      try {
        const res = await fetch('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
        if (!res.ok) {
          const txt = await res.text()
          append('Start failed: ' + txt)
          setStatus('error')
        }
      } catch (e) {
        append('Start failed: ' + (e?.message || e))
        setStatus('error')
      }
    })

    $('stopBtn').addEventListener('click', async () => {
      try {
        await fetch('/api/stop', { method: 'POST' })
        append('--- stop requested ---')
        setStatus('stopping')
      } catch (e) {
        append('Stop failed: ' + (e?.message || e))
      }
    })
  </script>
</body>
</html>
  `)
})

// SSE endpoint for logs (single listener)
app.get('/api/run/stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.flushHeaders()

  const send = (line) => res.write(`data: ${line}\n\n`)
  currentSSE = { send, res }

  req.on('close', () => {
    if (currentSSE && currentSSE.res === res) currentSSE = null
  })
})

// Start a run
app.post('/api/run', async (req, res) => {
  const { login, password, soloPerLeek = 10, farmerTotal = 5, sleepMs = 1500, mode = 'both' } = req.body || {}

  // Prepare SSE sender
  const send = (line) => {
    if (currentSSE) currentSSE.send(line.replace(/\n/g, '\\n'))
  }

  // Cancel any existing job
  if (currentJob) currentJob.canceled = true

  // Create new job
  currentJob = makeJob(send)

  // Respond immediately
  res.status(202).send('started')

  try {
    await runBot(currentJob, { login, password, soloPerLeek, farmerTotal, sleepMs, mode })
  } catch (e) {
    send(`ERROR: ${(e?.message || e).toString()}`)
  } finally {
    // End SSE
    if (currentSSE) currentSSE.send('__END__')
    currentJob = null
  }
})

// Stop the current run
app.post('/api/stop', (req, res) => {
  if (currentJob) {
    currentJob.canceled = true
    if (currentSSE) currentSSE.send('[SYSTEM] Stop signal received.')
    return res.status(200).send('stopping')
  }
  return res.status(200).send('no job')
})

app.listen(PORT, () => {
  console.log(`UI running at http://localhost:${PORT}`)

  // Auto-open browser unless disabled
  if (String(process.env.AUTO_OPEN || 'true').toLowerCase() !== 'false') {
    const url = `http://localhost:${PORT}`
    const platform = process.platform
    if (platform === 'darwin') {
      exec(`open "${url}"`)
    } else if (platform === 'win32') {
      exec(`start "" "${url}"`, { shell: 'cmd.exe' })
    } else {
      // Linux / others
      exec(`xdg-open "${url}" || sensible-browser "${url}" || x-www-browser "${url}"`)
    }
  }
})
