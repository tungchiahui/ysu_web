import { safeDashboardUrl } from './dashboard-data.mjs'

const API = 'https://api.gitcode.com/api/v5'
const MAX_AGE = 24 * 60 * 60_000
const cleanName = (value, fallback) => typeof value === 'string' && value.trim() && !value.includes('@') ? value.trim().slice(0, 100) : fallback
const empty = () => ({ enabled: false, unavailable: false, contributors: [], events: [], sources: [] })
const diagnosticCodes = new Set(['SYNC_BUDGET_EXCEEDED', 'INVALID_ORGANIZATION_REPOS', 'INVALID_ORGANIZATION_REPO',
  'INVALID_ORGANIZATION_NAMESPACE', 'INVALID_ORGANIZATION_PAGINATION', 'ORGANIZATION_REPO_LIMIT',
  'INVALID_CONTRIBUTORS', 'INVALID_CODE_EVENTS', 'INVALID_CODE_PERSON', 'CONFLICTING_CODE_PERSON',
  'ABORT_LISTENERS_UNSUPPORTED', 'ABORT_SIGNAL_UNSUPPORTED', 'INVALID_TOKEN_FORMAT', 'UPSTREAM_FETCH_FAILED',
  'UPSTREAM_BODY_FAILED', 'INVALID_REQUEST_HEADERS', 'UPSTREAM_REDIRECT', 'INVALID_GITCODE_REPOS',
  'OPAQUE_REDIRECT', 'OPAQUE_RESPONSE', 'INVALID_HTTP_RESPONSE', 'GITCODE_REQUEST_TIMEOUT'])
function diagnostic(error) {
  if (error?.message === 'UPSTREAM_UNAUTHORIZED') return 'HTTP_401'
  if (/^UPSTREAM_HTTP_[1-5]\d\d$/.test(error?.message || '')) return error.message.replace('UPSTREAM_', '')
  if (Number.isInteger(error?.status) && error.status >= 300 && error.status <= 599) return `HTTP_${error.status}`
  if (error?.name === 'SyntaxError') return 'INVALID_JSON_RESPONSE'
  if (error?.name === 'TypeError') return 'TYPE_ERROR'
  return diagnosticCodes.has(error?.message) ? error.message : 'READ_FAILED'
}

function repositoryPath(repo) {
  if (typeof repo !== 'string' || repo.length > 300 || !/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(repo) || repo.split('/').some(part => part === '.' || part === '..')) throw new Error('INVALID_GITCODE_REPOS')
  return { key: repo.toLowerCase(), repo, href: `https://gitcode.com/${repo}` }
}

function repository(value) {
  if (typeof value !== 'string' || value.length > 300 || !/^https:\/\//.test(value)) throw new Error('INVALID_GITCODE_REPOS')
  const url = new URL(value)
  if (url.hostname !== 'gitcode.com' || url.username || url.password || url.port || url.search || url.hash) throw new Error('INVALID_GITCODE_REPOS')
  const repo = url.pathname.replace(/\/$/, '').replace(/\.git$/, '').slice(1)
  return repositoryPath(repo)
}

export function dashboardGitcodeRepositories(env) {
  const raw = String(env.DASHBOARD_GITCODE_REPOS || '')
  if (raw.length > 4000) throw new Error('INVALID_GITCODE_REPOS')
  const rows = raw.split(',').map(value => value.trim()).filter(Boolean)
  const repos = new Map()
  for (const value of rows) {
    const row = repository(value.startsWith('https://') ? value : `https://gitcode.com/${value}`)
    repos.set(row.key, row)
  }
  if (repos.size > 5) throw new Error('INVALID_GITCODE_REPOS')
  return [...repos.values()]
}

export function dashboardGitcodeOrganization(env) {
  const raw = String(env.DASHBOARD_GITCODE_ORG || '').trim()
  if (!raw) return ''
  let name = raw
  if (raw.startsWith('https://')) {
    const url = new URL(raw)
    if (url.hostname !== 'gitcode.com' || url.username || url.password || url.port || url.search || url.hash) throw new Error('INVALID_GITCODE_ORG')
    name = url.pathname.replace(/\/$/, '').slice(1)
  }
  if (!/^[a-z\d_.-]{1,100}$/i.test(name) || ['.', '..'].includes(name)) throw new Error('INVALID_GITCODE_ORG')
  return name
}

function exclusions(env, org) {
  const raw = String(env.DASHBOARD_GITCODE_EXCLUDE_REPOS || '')
  if (raw.length > 16000) throw new Error('INVALID_GITCODE_EXCLUSIONS')
  return new Set(raw.split(',').map(value => value.trim()).filter(Boolean).map(value => {
    const source = repository(value.startsWith('https://') ? value : `https://gitcode.com/${value}`)
    if (org && source.repo.split('/')[0].toLowerCase() !== org.toLowerCase()) throw new Error('INVALID_GITCODE_EXCLUSIONS')
    return source.key
  }))
}

function peopleMap(raw) {
  const result = new Map()
  if (!raw) return result
  if (typeof raw !== 'string' || raw.length > 16000) throw new Error('INVALID_GITCODE_PEOPLE')
  const rows = JSON.parse(raw)
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('INVALID_GITCODE_PEOPLE')
  for (const person of rows) {
    if (!person || typeof person.name !== 'string' || !person.name.trim() || person.name.length > 100 || person.name.includes('@') || !Array.isArray(person.accounts) || !person.accounts.length || person.accounts.length > 20 || Object.keys(person).some(key => !['name', 'accounts'].includes(key))) throw new Error('INVALID_GITCODE_PEOPLE')
    for (const account of person.accounts) {
      if (typeof account !== 'string' || account.length > 300 || !/^(login|author|email):[^\s].*$/u.test(account)) throw new Error('INVALID_GITCODE_PEOPLE')
      const key = account.replace(/^login:(.*)$/, (_, name) => `login:${name.toLowerCase()}`).replace(/^email:(.*)$/, (_, email) => `email:${email.toLowerCase()}`)
      if (result.has(key) && result.get(key) !== person.name.trim()) throw new Error('INVALID_GITCODE_PEOPLE')
      result.set(key, person.name.trim())
    }
  }
  return result
}

function identity(person, mappings, scope = '') {
  const login = typeof person.login === 'string' && /^[a-z\d_.-]+(?:\[bot\])?$/i.test(person.login) ? person.login : ''
  const author = typeof person.name === 'string' ? person.name.trim() : ''
  const email = typeof person.email === 'string' ? person.email.trim().toLowerCase() : ''
  if (!login && !author && !email) throw new Error('INVALID_CODE_PERSON')
  const keys = [login && `login:${login.toLowerCase()}`, email && `email:${email}`, author && `author:${author}`].filter(Boolean)
  const names = [...new Set(keys.map(key => mappings.get(key)).filter(Boolean))]
  if (names.length > 1) throw new Error('CONFLICTING_CODE_PERSON')
  const memberName = names[0] || ''
  return {
    identity: memberName ? `member:${memberName}` : email ? `email:${email}` : login ? `login:${login.toLowerCase()}` : `${scope}:author:${author}`,
    memberName, login, name: memberName || cleanName(author, login || '未匹配作者'),
    avatar: safeDashboardUrl(person.avatar_url), href: login ? `https://gitcode.com/${login}` : ''
  }
}

const gitcodeActions = { push: '推送了代码', pushed: '推送了代码', 'pushed to': '推送了代码', 'pushed new': '推送了代码', merged: '合并了代码', accepted: '合并了代码', opened: '打开了事项', closed: '关闭了事项', reopened: '重新打开了事项', commented: '发表了评论', created: '创建了仓库内容', released: '发布了版本' }

async function readRepositories(org, request, markStage, state) {
  const progress = state.directoryProgress
  const found = new Map(progress?.repositories), ids = new Map(progress?.ids)
  const seenPages = new Set(progress?.seenPages)
  // 上限仅防止上游无限分页；超过时明确失败，不使用前10000项伪装完整列表。
  for (let page = progress?.page || 1; page <= 100; page++) {
    markStage('REQUEST')
    const value = await request(`${API}/orgs/${encodeURIComponent(org)}/repos?type=all&repo_type=code&per_page=100&page=${page}`)
    markStage('PARSE')
    if (!Array.isArray(value) || value.length > 100) throw new Error('INVALID_ORGANIZATION_REPOS')
    const pageKeys = []
    for (const row of value) {
      if (!row || (row.repo_type !== undefined && row.repo_type !== 'code')) throw new Error('INVALID_ORGANIZATION_REPO')
      // API 结构化路径用于定位项目，不将展示名称当地址，也无需再次解析完整URL。
      const structured = row.path !== undefined || row.namespace?.path !== undefined
      if (structured && (typeof row.path !== 'string' || typeof row.namespace?.path !== 'string')) throw new Error('INVALID_ORGANIZATION_REPO')
      const source = repositoryPath(structured ? `${row.namespace.path}/${row.path}` : row.full_name)
      if (source.repo.split('/')[0].toLowerCase() !== org.toLowerCase()) throw new Error('INVALID_ORGANIZATION_NAMESPACE')
      if (row.fork !== undefined && typeof row.fork !== 'boolean') throw new Error('INVALID_ORGANIZATION_REPO')
      pageKeys.push(source.key)
      if (row.id !== undefined) {
        if (!Number.isSafeInteger(row.id) || row.id < 0) throw new Error('INVALID_ORGANIZATION_REPO')
        const previous = ids.get(row.id)
        if (previous) found.delete(previous)
        ids.set(row.id, source.key)
      }
      found.set(source.key, { ...source, fork: Boolean(row.fork) })
    }
    if (value.length < 100) return [...found.values()].sort((a, b) => a.key.localeCompare(b.key))
    const signature = JSON.stringify(pageKeys.sort())
    if (seenPages.has(signature)) throw new Error('INVALID_ORGANIZATION_PAGINATION')
    seenPages.add(signature)
    if (state.background) state.directoryProgress = {
      page: page + 1, repositories: [...found], ids: [...ids], seenPages: [...seenPages]
    }
  }
  throw new Error('ORGANIZATION_REPO_LIMIT')
}

async function readRepository(source, kind, request, markStage, mappings, now, storageKey) {
  const base = `${API}/repos/${source.repo}`
  if (kind === 'people') {
    const value = await request(`${base}/contributors?type=authors`)
    markStage('PARSE')
    if (!Array.isArray(value) || value.some(person => !person || !Number.isSafeInteger(person.contributions) || person.contributions < 0)) throw new Error('INVALID_CONTRIBUTORS')
    const people = value.map(person => ({ ...identity(person, mappings, source.key), count: person.contributions }))
    if (storageKey) await Promise.all(people.map(async person => {
      if (person.identity.startsWith('email:') || person.identity.includes('@')) {
        person.identity = await digest(`${storageKey}:${person.identity}`)
      }
    }))
    return people
  }
  const value = await request(`${base}/events?per_page=20`)
  markStage('PARSE')
  if (!Array.isArray(value?.events)) throw new Error('INVALID_CODE_EVENTS')
  return value.events.slice(0, 20).flatMap((event, index) => {
    if (!event || event.filter_sensitive) return []
    const action = gitcodeActions[String(event.action_name || '').toLowerCase()]
    const at = Date.parse(event.created_at)
    if (!action || !Number.isFinite(at) || at > now() + 60_000) return []
    const publicProfile = typeof event.author?.web_url === 'string' ? /^https:\/\/gitcode\.com\/([a-z\d_.-]+)\/?$/i.exec(event.author.web_url) : null
    const person = { ...event.author, name: cleanName(event.author?.name_cn, event.author?.name),
      login: publicProfile?.[1] || event.author?.username || event.author_username }
    const actor = person.login || person.name || person.email ? identity(person, mappings) : { name: 'GitCode' }
    const eventId = /^[a-z\d_-]+$/i.test(String(event.id || '')) ? event.id : `${at}:${index}`
    return [{ id: `${source.key}:${eventId}`, repo: source.repo, actor: actor.name,
      actorLogin: actor.login || '', actorHref: actor.href || source.href, action, at, href: source.href }]
  })
}

async function digest(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

const SCAN_INTERVAL = 20_000
const MAX_REQUESTS = 24
const KV_READ_TIMEOUT = 1500

function checkpoint(raw) {
  const value = raw == null ? null : JSON.parse(raw)
  if (!value) return { cache: [], cursor: 0, checkedAt: 0 }
  if (!Array.isArray(value.cache) || !Number.isSafeInteger(value.cursor) || !Number.isFinite(value.checkedAt)) {
    throw new Error('INVALID_GITCODE_CACHE')
  }
  return value
}

async function boundedRead(kv, key) {
  let timer
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('GITCODE_CACHE_TIMEOUT')), KV_READ_TIMEOUT)
    })
    return await Promise.race([kv.get(key), timeout])
  } finally { clearTimeout(timer) }
}

function publicState(config, state, time, cacheUnavailable = false) {
  const { org, configured, excluded, token } = config
  const snapshot = entry => entry && time - entry.at > MAX_AGE ? { ...entry, value: null, at: undefined } : entry
  const discovery = snapshot(state.cache.get('organization'))
  const discovered = org ? discovery?.value : configured
  const repos = (discovered || []).filter(source => !excluded.has(source.key))
  const organization = org ? {
    name: org, href: `https://gitcode.com/${org}`, unavailable: Boolean(discovery?.unavailable),
    authenticated: Boolean(token), reason: discovery?.reason, failureStage: discovery?.failureStage,
    updatedAt: discovery?.at, discoveredCount: discovered?.length,
    includedCount: discovered ? repos.length : undefined, excludedCount: discovered ? discovered.length - repos.length : undefined
  } : undefined
  const status = entry => {
    if (entry?.reason === 'SYNC_BUDGET_EXCEEDED') return entry.at === undefined ? 'pending' : 'stale'
    if (entry?.unavailable) return entry.at === undefined ? 'failed' : 'stale'
    if (!entry) return 'pending'
    if (entry.next <= time) return entry.at === undefined ? 'pending' : 'stale'
    return 'synced'
  }
  const people = new Map(), events = [], sources = []
  let contributionCoverage = 0
  for (const source of repos) {
    const rows = snapshot(state.cache.get(`${source.key}:people`))
    const recent = snapshot(state.cache.get(`${source.key}:events`))
    const stamps = [rows?.at, recent?.at].filter(Number.isFinite)
    const contributionsStatus = status(rows), eventsStatus = status(recent)
    if (rows?.value) contributionCoverage++
    sources.push({
      key: source.key, repo: source.repo, href: source.href, fork: source.fork,
      pending: !rows || !recent || rows.next <= time || recent.next <= time, unavailable: Boolean(rows?.unavailable || recent?.unavailable),
      contributionsUnavailable: !rows || rows.unavailable, eventsUnavailable: !recent || recent.unavailable,
      contributionsReason: rows?.reason, eventsReason: recent?.reason,
      contributionsFailureStage: rows?.failureStage, eventsFailureStage: recent?.failureStage,
      contributionsStatus, eventsStatus, contributionsUpdatedAt: rows?.at, eventsUpdatedAt: recent?.at,
      authorContributions: rows?.value?.reduce((sum, person) => sum + person.count, 0),
      authorCount: rows?.value?.length, eventCount: recent?.value?.length,
      updatedAt: stamps.length ? Math.min(...stamps) : undefined
    })
    for (const person of rows?.value || []) {
      const existing = people.get(person.identity)
      if (existing) {
        existing.count += person.count
        if (!existing.avatar) existing.avatar = person.avatar
        if (!existing.href) existing.href = person.href
      } else people.set(person.identity, { ...person, href: person.href || source.href })
    }
    events.push(...recent?.value || [])
  }
  const stamps = sources.map(source => source.updatedAt).filter(Number.isFinite)
  return {
    enabled: true, unavailable: Boolean(cacheUnavailable || discovery?.unavailable || sources.some(source => source.unavailable)),
    syncing: Boolean((org && !discovery && !cacheUnavailable) || (state.background && discovery && discovery.next <= time) || sources.some(source => source.pending)),
    organization, sources, contributionCoverage, contributionTotal: discovered ? repos.length : undefined,
    syncMode: state.syncMode || 'memory',
    ...(cacheUnavailable ? { cacheUnavailable: true } : {}),
    updatedAt: stamps.length ? Math.min(...stamps) : undefined,
    contributors: [...people.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 8)
      .map(({ identity: _identity, ...person }, index) => ({ ...person, key: `gitcode-person-${index + 1}` })),
    events: events.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)).slice(0, 20)
  }
}

export function createDashboardGitcode({ json, now = Date.now, budgetMs = 8000, concurrency = 4,
  requestTimeoutMs = 3000, maxRequests = MAX_REQUESTS, elapsedNow = Date.now } = {}) {
  const scopes = new Map()
  return async (env, { kv, waitUntil } = {}) => {
    let config
    try {
      const org = dashboardGitcodeOrganization(env)
      const configured = org ? [] : dashboardGitcodeRepositories(env)
      const excluded = exclusions(env, org)
      if (!org && !configured.length) return empty()
      config = { org, configured, excluded, mappings: peopleMap(env.DASHBOARD_GITCODE_PEOPLE), token: env.DASHBOARD_GITCODE_TOKEN }
    } catch { return { ...empty(), enabled: true, unavailable: true, configurationError: true } }
    const { org, configured, excluded, token } = config
    const scope = JSON.stringify([org.toLowerCase(), configured.map(row => row.key), [...excluded].sort(), token || '', env.DASHBOARD_GITCODE_PEOPLE || '',
      env.DASHBOARD_PUBLIC || '', env.DASHBOARD_ACCESS_CODE || ''])
    if (!scopes.has(scope)) {
      if (scopes.size >= 4) scopes.delete(scopes.keys().next().value)
      scopes.set(scope, { cache: new Map(), cursor: 0 })
    }
    const state = scopes.get(scope)
    const hasWaitUntil = typeof waitUntil === 'function'
    if (hasWaitUntil && typeof kv?.get === 'function' && typeof kv?.put === 'function') return serveCheckpoint(config, state, scope, kv, waitUntil)
    // 还未绑定 KV 时继续使用实例内缓存。Pages 运行时仍采用单请求超时和分批调度。
    state.background = hasWaitUntil
    if (now() < (state.nextBatchAt || 0)) return publicState(config, state, now())
    if (!state.readPending) state.readPending = sync(config, state).then(() => publicState(config, state, now()))
      .finally(() => { state.readPending = undefined })
    return state.readPending
  }

  async function serveCheckpoint(config, state, scope, kv, waitUntil) {
    let latest
    try {
      state.storageKey ||= digest(scope).then(hash => `dashboard_gitcode_v1_${hash}`)
      const key = await state.storageKey
      const current = await boundedRead(kv, key)
      latest = checkpoint(current)
      if (latest.checkedAt > (state.saved?.checkedAt || 0)) state.storageWriteFailed = false
      if (!state.saved || latest.checkedAt >= state.saved.checkedAt) state.saved = latest
      const saved = state.saved
      const active = { ...saved, background: true, syncMode: 'kv', cache: new Map(saved.cache) }
      const view = publicState(config, active, now(), Boolean(state.storageWriteFailed))
      if (latest.checkedAt === saved.checkedAt && !state.syncPending && now() >= Math.max(saved.nextBatchAt || 0, state.retryStorageAt || 0)) {
        // 每个实例合并并发轮询。KV 不提供原子锁，写入前核对底稿，统计值以仓库快照覆盖。
        state.syncPending = (async () => {
          const checkedAt = now()
          await sync(config, active, key)
          if (await boundedRead(kv, key) !== current) return
          const { cache, cursor, directoryProgress, rateLimitedUntil, nextBatchAt } = active
          const updated = { cache: [...cache], cursor, directoryProgress, rateLimitedUntil, nextBatchAt, checkedAt }
          await kv.put(key, JSON.stringify(updated))
          if (!state.saved || checkedAt >= state.saved.checkedAt) state.saved = updated
          state.storageWriteFailed = false
        })().catch(() => {
          state.storageWriteFailed = true
          state.retryStorageAt = now() + SCAN_INTERVAL
        })
          .finally(() => { state.syncPending = undefined })
        waitUntil(state.syncPending)
      }
      return view
    } catch {
      const saved = state.saved
      return publicState(config, { background: true, syncMode: 'kv', cache: new Map(saved?.cache) }, now(), true)
    }
  }

  async function sync(config, state, storageKey) {
    const { org, configured, excluded, mappings, token } = config
    const { cache, background } = state
    const headers = { 'User-Agent': 'YSU-Team-Dashboard', Accept: 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    const ttl = token ? 10 * 60_000 : 30 * 60_000
    const startTime = now()
    const deadline = elapsedNow() + budgetMs
    const timeoutMs = Math.min(requestTimeoutMs, budgetMs)
    const controller = new AbortController()
    let rejectBudget, issued = 0
    const interrupted = new Promise((_, reject) => { rejectBudget = reject })
    // 批次可能在达到请求上限或退避期间没有任何在途请求。
    interrupted.catch(() => {})
    const timer = setTimeout(() => {
      rejectBudget(new Error('SYNC_BUDGET_EXCEEDED'))
      controller.abort()
    }, budgetMs)
    const canRequest = () => !controller.signal.aborted && (!background ||
      (issued < maxRequests && elapsedNow() + timeoutMs <= deadline && now() >= (state.rateLimitedUntil || 0)))
    const options = { headers, redirect: 'manual' }
    async function request(url) {
      if (token && !/^[\x21-\x7e]{1,4096}$/.test(token)) throw new Error('INVALID_TOKEN_FORMAT')
      if (!controller.signal) throw new Error('ABORT_SIGNAL_UNSUPPORTED')
      if (!canRequest()) throw new Error('SYNC_BUDGET_EXCEEDED')
      if (!background) return Promise.race([json(url, { ...options, signal: controller.signal }), interrupted])
      issued++
      const upstream = new AbortController()
      let timeout
      const timedOut = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error('GITCODE_REQUEST_TIMEOUT'))
          upstream.abort()
        }, timeoutMs)
      })
      try {
        return await Promise.race([json(url, { ...options, signal: upstream.signal }), timedOut, interrupted])
      } finally {
        clearTimeout(timeout)
        if (controller.signal.aborted) upstream.abort()
      }
    }
    async function cached(key, load) {
      const entry = cache.get(key)
      if (entry && now() < entry.next) return
      let stage = 'REQUEST'
      try {
        const value = await load(value => { stage = value })
        const at = now()
        cache.set(key, { value, at, next: at + ttl, unavailable: false })
        if (key === 'organization') state.directoryProgress = undefined
      } catch (error) {
        const reason = diagnostic(error)
        if (background && reason === 'SYNC_BUDGET_EXCEEDED') return
        const at = now()
        const stale = entry?.at !== undefined && at - entry.at <= MAX_AGE
        const delay = background && reason === 'HTTP_429' ? Math.max(60_000, error.retryAfterMs || 0)
          : background && ['HTTP_401', 'HTTP_403'].includes(reason) ? ttl : 60_000
        if (background && reason === 'HTTP_429') state.rateLimitedUntil = Math.max(state.rateLimitedUntil || 0, at + delay)
        cache.set(key, { value: stale ? entry.value : null, at: stale ? entry.at : undefined, next: at + delay,
          unavailable: true, reason, failureStage: stage })
        if (key === 'organization' && stage === 'PARSE') state.directoryProgress = undefined
      }
    }

    try {
      if (org && canRequest()) await cached('organization', markStage => readRepositories(org, request, markStage, state))
      const discovery = cache.get('organization')
      const discovered = org ? (discovery?.value && now() - discovery.at <= MAX_AGE ? discovery.value : []) : configured
      const repos = discovered.filter(source => !excluded.has(source.key))
      const liveKeys = new Set(repos.flatMap(source => [`${source.key}:people`, `${source.key}:events`]))
      for (const key of cache.keys()) if (key !== 'organization' && !liveKeys.has(key)) cache.delete(key)
      const jobs = repos.flatMap(source => ['people', 'events'].map(kind => ({ source, kind })))
      let taken = 0
      const start = state.cursor % Math.max(1, jobs.length)
      async function worker() {
        while (taken < jobs.length && canRequest()) {
          const index = (start + taken++) % jobs.length
          state.cursor = (index + 1) % jobs.length
          const { source, kind } = jobs[index]
          await cached(`${source.key}:${kind}`, markStage => readRepository(source, kind, request, markStage, mappings, now, storageKey))
        }
      }
      await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker))
      if (background) {
        let due = org ? (discovery?.next ?? startTime) : Infinity
        for (const key of liveKeys) due = Math.min(due, cache.get(key)?.next ?? startTime)
        state.nextBatchAt = Math.max(startTime + SCAN_INTERVAL, state.rateLimitedUntil || 0, Number.isFinite(due) ? due : startTime + ttl)
      }
    } finally { clearTimeout(timer) }
  }
}
