// auto_fight.js
import 'dotenv/config'
import axios from 'axios'
import { CookieJar } from 'tough-cookie'
import { wrapper } from 'axios-cookiejar-support'

const BASE = 'https://leekwars.com'
const jar = new CookieJar()
const http = wrapper(axios.create({
  baseURL: BASE,
  withCredentials: true,
  jar
}))

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// ------------------------- UTILS -------------------------
function requireEnv(name) {
  const v = (process.env[name] || '').trim()
  if (!v || v.toLowerCase() === 'your_login' || v.toLowerCase() === 'your_password') {
    throw new Error(`Missing ${name}. Set it in .env with a real value.`)
  }
  return v
}

async function getCookieValue(key) {
  const cookies = await jar.getCookies(BASE)
  const c = cookies.find(x => x.key === key)
  return c?.value || null
}

// Returns JWT from Authorization header, or token cookie if present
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

// ------------------------- AUTH -------------------------
async function login(login, password) {
  let data
  try {
    const res = await http.post('/api/farmer/login', {
      login,
      password,
      keep_connected: true
    })
    data = res.data
  } catch (e) {
    const srv = e?.response?.data
    const msg = srv?.error || srv?.message || e.message
    throw new Error(`Login failed: ${msg}`)
  }

  if (!data?.farmer) {
    const msg = data?.error || data?.message || 'no farmer object returned'
    throw new Error(`Login failed: ${msg}`)
  }

  const token = data.token
  if (token) http.defaults.headers.common.Authorization = `Bearer ${token}`
  return { farmer: data.farmer, token }
}

// ------------------------- GARDEN (summary) -------------------------
async function getGarden() {
  const { data } = await http.get('/api/garden/get')
  if (!data?.garden) throw new Error(`Garden.get failed: ${JSON.stringify({ error: data?.error, message: data?.message })}`)
  return data.garden
}

// ------------------------- OPPONENTS (GET; NO TOKEN IN PATH) -------------------------
async function getLeekOpponents(leekId) {
  await ensureBearerHeader()
  // Canonical shape: GET /api/garden/get-leek-opponents/{leek_id}
  try {
    const { data } = await http.get(`/api/garden/get-leek-opponents/${leekId}`)
    if (!data) throw new Error('empty payload')
    return data
  } catch (e) {
    // Fallback: some instances accept ?token=… as query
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
  // Canonical shape: GET /api/garden/get-farmer-opponents
  try {
    const { data } = await http.get('/api/garden/get-farmer-opponents')
    if (!data) throw new Error('empty payload')
    return data
  } catch (e) {
    // Fallback with ?token=
    const bearer = await getBearer()
    const url = bearer
      ? `/api/garden/get-farmer-opponents?token=${encodeURIComponent(bearer)}`
      : `/api/garden/get-farmer-opponents`
    const { data } = await http.get(url)
    if (!data) throw new Error('empty payload')
    return data
  }
}

// ------------------------- START FIGHTS (POST) -------------------------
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
    // Fallback variant
    const { data } = await http.post('/api/garden/start-farmer-fight', {
      leek_id: Array.isArray(leekIds) ? leekIds[0] : leekIds,
      target_id: targetFarmerId
    })
    return data
  }
}

// ------------------------- HELPERS -------------------------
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

// ------------------------- MAIN -------------------------
async function run() {
  const LOGIN = requireEnv('LEEKWARS_LOGIN')
  const PASSWORD = requireEnv('LEEKWARS_PASSWORD')
  const MAX_FIGHTS_PER_LEEK = parseInt(process.env.MAX_FIGHTS_PER_LEEK || '10', 10)
  const MAX_FARMER_FIGHTS = parseInt(process.env.MAX_FARMER_FIGHTS || '5', 10)
  const SLEEP = parseInt(process.env.SLEEP_MS_BETWEEN_CALLS || '1500', 10)
  const DEBUG = /^true$/i.test(process.env.DEBUG || '')

  console.log('Logging in…')
  const { farmer } = await login(LOGIN, PASSWORD)
  console.log(`Logged in as ${farmer.name} (id=${farmer.id})`)

  // Optional summary
  try { await getGarden() } catch { /* ignore summary failures */ }

  const leeks = Object.values(farmer?.leeks || {}).map(l => ({ id: l.id, name: l.name, talent: l.talent }))
  console.log(`Found ${leeks.length} leeks.`)

  // -------- SOLO fights --------
  for (const leek of leeks) {
    let fightsLaunched = 0
    console.log(`\n=== Leek ${leek.name} (${leek.id}) ===`)

    while (fightsLaunched < MAX_FIGHTS_PER_LEEK) {
      const opp = await getLeekOpponents(leek.id)
      const enemies = extractOpponents(opp)
      const fightsLeft = extractFightsLeft(opp)

      if (DEBUG && !fightsLeft) console.log('(debug solo payload)', JSON.stringify(opp))
      if (!fightsLeft) { console.log('No solo fights left for this leek.'); break }
      if (!enemies.length) { console.log('No available solo enemies.'); break }

      const enemy = pickLowestTalent(enemies, 'talent')
      console.log(`Starting solo fight ${fightsLaunched + 1}/${MAX_FIGHTS_PER_LEEK} vs ${enemy.name} (id=${enemy.id}, talent=${enemy.talent})`)

      const res = await startSoloFight(leek.id, enemy.id)
      if (!res?.fight && res?.error) {
        console.warn('Solo fight start failed:', res.error || res.message || res)
        if (/token|cooldown|limit|fights|unauthor/i.test(`${res.error} ${res.message}`)) break
        await sleep(SLEEP)
        continue
      }

      console.log(`Solo fight started! fightId=${res.fight ?? res.fight_id ?? res.id ?? 'unknown'}`)
      fightsLaunched++
      await sleep(SLEEP)
    }
  }

  // -------- FARMER fights fallback (global) --------
  const myLeekIds = leeks.map(l => l.id)
  let farmerFightsLaunched = 0

  while (farmerFightsLaunched < MAX_FARMER_FIGHTS) {
    const farmerOpp = await getFarmerOpponents()
    const enemies = extractOpponents(farmerOpp)
    const fightsLeft = extractFightsLeft(farmerOpp)

    if (DEBUG && !fightsLeft) console.log('(debug farmer payload)', JSON.stringify(farmerOpp))
    if (!fightsLeft) { console.log('\nNo farmer fights left today.'); break }
    if (!enemies.length) { console.log('\nNo farmer opponents available.'); break }

    const target = pickLowestTalent(enemies, 'talent')
    console.log(`\nStarting farmer fight ${farmerFightsLaunched + 1}/${MAX_FARMER_FIGHTS} vs farmer ${target.name} (id=${target.id}, talent=${target.talent}) with leeks ${myLeekIds.join(', ')}`)

    const res = await startFarmerFight(myLeekIds, target.id)
    if (!res?.fight && res?.error) {
      console.warn('Farmer fight start failed:', res.error || res.message || res)
      if (/token|cooldown|limit|fights|unauthor/i.test(`${res.error} ${res.message}`)) break
      await sleep(SLEEP)
      continue
    }

    console.log(`Farmer fight started! fightId=${res.fight ?? res.fight_id ?? res.id ?? 'unknown'}`)
    farmerFightsLaunched++
    await sleep(SLEEP)
  }

  console.log('\nDone.')
}

run().catch(err => {
  const msg = err?.message || String(err)
  console.error(msg)
  process.exit(1)
})
