import test from 'node:test'
import assert from 'node:assert/strict'
import { dashboardGitcodeRepositories, createDashboardGitcode } from '../utils/dashboard-gitcode.mjs'
import { createDashboardService } from '../utils/dashboard-service.mjs'

const instant = Date.parse('2026-10-23T00:00:00Z'), at = '2026-10-22T23:00:00Z'
const config = { DASHBOARD_GITCODE_REPOS: 'team/robot,team/docs' }
function upstream(calls = []) {
  return async (url, options) => {
    calls.push({ url: String(url), ...options })
    const docs = url.includes('/team/docs/')
    if (url.includes('/contributors')) return [{ name: docs ? 'Author Two' : 'Author One', email: docs ? 'private-two@example.test' : 'private-one@example.test', contributions: docs ? 3 : 5 }]
    return { events: [{ id: docs ? 11 : 10, action_name: 'pushed', author: { username: docs ? 'coder-two' : 'coder-one', name: docs ? 'Author Two' : 'Author One' }, created_at: at }], has_next_page: false }
  }
}

test('只接GitCode：支持完整地址、简写、克隆地址并去重，忽略原GitHub变量', () => {
  const repos = dashboardGitcodeRepositories({ DASHBOARD_GITCODE_REPOS: 'team/robot,https://gitcode.com/team/docs.git/,https://gitcode.com/team/robot' })
  assert.deepEqual(repos.map(row => row.repo), ['team/robot', 'team/docs'])
  assert.equal(dashboardGitcodeRepositories({ DASHBOARD_GITHUB_REPOS: 'team/repo' }).length, 0)
})

test('拒绝GitHub及其它主机、用户信息、查询、端口、非法路径和超过五个仓库', () => {
  for (const url of ['https://github.com/a/b', 'http://gitcode.com/a/b', 'https://gitcode.com.evil.test/a/b', 'https://user:pass@gitcode.com/a/b', 'https://gitcode.com:8443/a/b', 'https://gitcode.com/a/b?access_token=never', 'https://gitcode.com/a/b#readme', 'https://gitcode.com/a/b/issues', 'https://gitcode.com/a/%2e%2f']) {
    assert.throws(() => dashboardGitcodeRepositories({ DASHBOARD_GITCODE_REPOS: url }))
  }
  assert.throws(() => dashboardGitcodeRepositories({ DASHBOARD_GITCODE_REPOS: Array.from({ length: 6 }, (_, i) => `team/repo-${i}`).join(',') }))
})

test('作者与动态转展示字段，令牌只进请求头，邮箱不发送到网页', async () => {
  const calls = [], read = createDashboardGitcode({ json: upstream(calls), now: () => instant })
  const data = await read({ ...config, DASHBOARD_GITCODE_TOKEN: 'gitcode-test-token-only' })
  assert.equal(data.sources.length, 2)
  assert.deepEqual(data.contributors.map(person => person.count), [5, 3])
  assert.equal(data.events[0].action, '推送了代码')
  assert.equal(data.events.find(event => event.repo === 'team/robot').actor, 'Author One')
  assert(!JSON.stringify(data).includes('@example.test'))
  assert(!JSON.stringify(data).includes('test-token-only'))
  for (const call of calls) {
    assert.equal(new URL(call.url).origin, 'https://api.gitcode.com')
    assert.equal(new URL(call.url).searchParams.has('access_token'), false)
    assert.equal(call.headers.Authorization, 'Bearer gitcode-test-token-only')
  }
  assert(calls.some(call => call.url.endsWith('contributors?type=authors')))
})

test('多账号、作者与邮箱映射合并人员，动态同步姓名，映射不泄露邮箱', async () => {
  const people = JSON.stringify([{ name: '示例成员甲', accounts: ['email:PRIVATE-ONE@example.test', 'author:Author Two', 'login:coder-one', 'login:coder-two'] }])
  const data = await createDashboardGitcode({ json: upstream(), now: () => instant })({ ...config, DASHBOARD_GITCODE_PEOPLE: people })
  assert.equal(data.contributors.length, 1)
  assert.equal(data.contributors[0].name, '示例成员甲')
  assert.equal(data.contributors[0].memberName, '示例成员甲')
  assert.equal(data.contributors[0].count, 8)
  assert(data.events.every(event => event.actor === '示例成员甲'))
  assert(!JSON.stringify(data).includes('@example.test'))
})

test('不同邮箱同名不合并，无邮箱同名跨仓库也不自动合并', async () => {
  for (const email of [true, false]) {
    const data = await createDashboardGitcode({ now: () => instant, json: async (url, options) => url.includes('/contributors')
      ? [{ name: '同名', email: email ? (url.includes('/docs/') ? 'one@example.test' : 'two@example.test') : undefined, contributions: 2 }]
      : upstream()(url, options) })(config)
    assert.equal(data.contributors.length, 2)
    assert.notEqual(data.contributors[0].key, data.contributors[1].key)
  }
})

test('GitCode贡献接口返回超过100位作者时仍完整汇总，再截取榜单前8名', async () => {
  const data = await createDashboardGitcode({ now: () => instant, json: async url => url.includes('/contributors')
    ? Array.from({ length: 120 }, (_, index) => ({ name: `作者${index}`, email: `author-${index}@example.test`, contributions: index + 1 }))
    : { events: [] } })({ DASHBOARD_GITCODE_REPOS: 'team/robot' })
  assert.equal(data.contributors.length, 8)
  assert.equal(data.contributors[0].name, '作者119')
  assert.equal(data.contributors[0].count, 120)
})

test('单仓库单项失败不影响另一个模块和其它仓库，错误不当作零条成功', async () => {
  const data = await createDashboardGitcode({ now: () => instant, json: async (url, options) => {
    if (url.includes('/robot/contributors')) throw new Error('private upstream error')
    return upstream()(url, options)
  } })(config)
  assert.equal(data.unavailable, true)
  assert.equal(data.contributors[0].count, 3)
  assert.equal(data.events.length, 2)
  assert.equal(data.sources[0].contributionsUnavailable, true)
  assert.equal(data.sources[0].eventsUnavailable, false)
  assert.equal(data.sources[1].unavailable, false)
  assert(!JSON.stringify(data).includes('private upstream error'))
})

test('缓存合并并发请求，失败后退避，旧值和更新时间最多保留一天', async () => {
  let clock = instant, fail = false
  const calls = [], base = upstream(calls)
  const read = createDashboardGitcode({ now: () => clock, json: async (url, options) => {
    if (fail && url.includes('/robot/')) { calls.push({ url }); throw new Error('down') }
    return base(url, options)
  } })
  const settings = { ...config, DASHBOARD_GITCODE_TOKEN: 'test-only' }
  await Promise.all([read(settings), read(settings), read(settings)])
  assert.equal(calls.length, 4)
  clock += 11 * 60_000; fail = true
  const stale = await read(settings)
  assert.equal(stale.contributors.find(person => person.name === 'Author One').count, 5)
  assert.equal(stale.sources[0].updatedAt, instant)
  assert.equal(stale.sources[0].unavailable, true)
  const count = calls.length
  await read(settings)
  assert.equal(calls.length, count)
  clock = instant + 24 * 60 * 60_000 + 1
  const expired = await read(settings)
  assert.equal(expired.contributors.length, 1)
  assert.equal(expired.sources[0].updatedAt, undefined)
  assert.equal(expired.contributors[0].name, 'Author Two')
})

test('未知及敏感事件、无效日期、危险头像和邮件名称不直接展示', async () => {
  const data = await createDashboardGitcode({ now: () => instant, json: async url => url.includes('/contributors')
    ? [{ name: 'private@example.test', email: 'private@example.test', contributions: 5, avatar_url: 'javascript:alert(1)' }]
    : { events: [
      { action_name: 'unknown', created_at: at }, { action_name: 'pushed', created_at: 'invalid' },
      { action_name: 'pushed', created_at: at, filter_sensitive: true },
      { action_name: 'pushed', created_at: at, author: { name: 'private@example.test' } }
    ] } })({ DASHBOARD_GITCODE_REPOS: 'team/robot' })
  assert.equal(data.events.length, 1)
  assert.equal(data.contributors[0].avatar, '')
  assert.equal(data.contributors[0].href, 'https://gitcode.com/team/robot')
  assert(!JSON.stringify(data).includes('private@example.test'))
})

test('无配置隐藏，错误配置或人员冲突明确报错且不访问GitCode', async () => {
  const calls = [], read = createDashboardGitcode({ json: upstream(calls), now: () => instant })
  assert.equal((await read({})).enabled, false)
  for (const settings of [{ DASHBOARD_GITCODE_REPOS: 'https://github.com/a/b' }, { ...config, DASHBOARD_GITCODE_PEOPLE: '{}' }, { ...config, DASHBOARD_GITCODE_PEOPLE: JSON.stringify([{ name: '甲', accounts: ['login:dev'] }, { name: '乙', accounts: ['login:DEV'] }]) }]) {
    const data = await read(settings)
    assert.equal(data.configurationError, true)
    assert.equal(data.unavailable, true)
  }
  assert.equal(calls.length, 0)
})

test('上游格式错误不伪装为空贡献，正常动态继续展示', async () => {
  for (const invalid of [[{ name: 'wrong', contributions: -1 }], [{ name: 'wrong', contributions: '3' }], [{ contributions: 1 }], { message: 'not an array' }]) {
    const data = await createDashboardGitcode({ now: () => instant, json: async (url, options) => url.includes('/contributors') ? invalid : upstream()(url, options) })({ DASHBOARD_GITCODE_REPOS: 'team/robot' })
    assert.equal(data.sources[0].contributionsUnavailable, true)
    assert.equal(data.events.length, 1)
  }
})

test('更换凭证或人员配置不复用旧缓存，接口兼容缓存中的旧页面', async () => {
  const calls = [], base = upstream(calls)
  const service = createDashboardService({ now: () => instant, fetcher: async (url, options) => {
    if (String(url).includes('open.feishu.cn')) return Response.json(String(url).includes('/auth/')
      ? { code: 0, tenant_access_token: 'test-tenant' } : { code: 0, data: { items: [], has_more: false } })
    return Response.json(await base(String(url), options))
  } })
  const settings = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test', FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_REPOS: 'team/robot' }
  const request = new Request('https://example.test/api/dashboard')
  const first = await (await service({ request, env: settings })).json()
  assert.deepEqual(first.development, first.github)
  await service({ request, env: settings })
  assert.equal(calls.length, 2)
  await service({ request, env: { ...settings, DASHBOARD_GITCODE_TOKEN: 'rotated-test-only' } })
  assert.equal(calls.length, 4)
  const mapped = await (await service({ request, env: { ...settings, DASHBOARD_GITCODE_PEOPLE: JSON.stringify([{ name: '成员甲', accounts: ['author:Author One'] }]) } })).json()
  assert.equal(mapped.development.contributors[0].name, '成员甲')
  assert.equal(calls.length, 6)
})

const organizationConfig = { DASHBOARD_GITCODE_ORG: 'team', DASHBOARD_GITCODE_TOKEN: 'org-test-token-only' }
const organizationRows = count => Array.from({ length: count }, (_, i) => ({ id: i + 1, full_name: `team/repo-${String(i).padStart(3, '0')}`, repo_type: 'code', fork: i === 1 }))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

test('组织配置仅接受GitCode组织路径，优先于旧单仓库设置，错误排除项不发请求', async () => {
  const { dashboardGitcodeOrganization } = await import('../utils/dashboard-gitcode.mjs')
  assert.equal(dashboardGitcodeOrganization({ DASHBOARD_GITCODE_ORG: ' https://gitcode.com/ysu_RM/ ' }), 'ysu_RM')
  for (const name of ['https://evil.test/team', 'https://gitcode.com/team/repo', 'https://gitcode.com/team?access_token=bad', 'https://user:pass@gitcode.com/team', '.', '..', 'team/repo']) assert.throws(() => dashboardGitcodeOrganization({ DASHBOARD_GITCODE_ORG: name }))
  const calls = []
  const read = createDashboardGitcode({ json: async url => { calls.push(url); return [] } })
  assert.equal((await read({ ...organizationConfig, DASHBOARD_GITCODE_REPOS: 'old-invalid-ignored' })).organization.includedCount, 0)
  assert.equal(calls.length, 1)
  assert(!calls[0].includes('/repos/old-invalid'))
  assert.equal((await read({ ...organizationConfig, DASHBOARD_GITCODE_EXCLUDE_REPOS: 'other/repo' })).configurationError, true)
  assert.equal(calls.length, 1)
})

test('完整读取205个组织仓库，超过100项分页、排除与同路径去重，最多4个请求并发', async () => {
  const rows = organizationRows(205), pages = [], calls = []
  let active = 0, maximum = 0
  const read = createDashboardGitcode({ now: () => instant, json: async (url, options) => {
    calls.push(url)
    assert.equal(options.headers.Authorization, 'Bearer org-test-token-only')
    active++; maximum = Math.max(maximum, active)
    await pause(1)
    try {
      const address = new URL(url)
      if (address.pathname.includes('/orgs/')) {
        const page = Number(address.searchParams.get('page')); pages.push(page)
        assert.equal(address.searchParams.get('type'), 'all')
        assert.equal(address.searchParams.get('repo_type'), 'code')
        assert.equal(address.searchParams.get('per_page'), '100')
        return rows.slice((page - 1) * 100, page * 100)
      }
      return url.includes('/contributors') ? [{ name: 'Example Author', email: 'private-org@example.test', contributions: 1 }] : { events: [] }
    } finally { active-- }
  } })
  const data = await read({ ...organizationConfig, DASHBOARD_GITCODE_EXCLUDE_REPOS: 'team/repo-000,https://gitcode.com/team/repo-000.git/' })
  assert.deepEqual(pages, [1, 2, 3])
  assert(maximum <= 4)
  assert.equal(data.organization.discoveredCount, 205)
  assert.equal(data.organization.excludedCount, 1)
  assert.equal(data.sources.length, 204)
  assert.equal(data.contributors[0].count, 204)
  assert.equal(data.sources.find(source => source.repo === 'team/repo-001').fork, true)
  assert(!calls.some(url => url.includes('/repos/team/repo-000/')))
  assert(!JSON.stringify(data).includes('private-org@example.test'))
  assert(!JSON.stringify(data).includes('org-test-token-only'))
  assert.equal(data.syncing, false)
  assert.equal(data.unavailable, false)
})

test('整页100项继续读空尾页；同仓库或同ID不会重复累计，Fork不会擅自丢弃', async () => {
  let pages = 0
  const rows = organizationRows(100)
  const full = await createDashboardGitcode({ json: async url => {
    if (url.includes('/orgs/')) { pages++; return pages === 1 ? rows : [] }
    return url.includes('/contributors') ? [] : { events: [] }
  } })(organizationConfig)
  assert.equal(pages, 2)
  assert.equal(full.sources.length, 100)
  const duplicates = await createDashboardGitcode({ json: async url => url.includes('/orgs/')
    ? [{ id: 1, full_name: 'team/old' }, { id: 1, full_name: 'team/renamed', fork: true }, { id: 1, full_name: 'team/renamed', fork: true }]
    : url.includes('/contributors') ? [{ name: 'Author', contributions: 2 }] : { events: [] } })(organizationConfig)
  assert.deepEqual(duplicates.sources.map(source => source.repo), ['team/renamed'])
  assert.equal(duplicates.contributors[0].count, 2)
})

test('组织分页重复、跨组织、非法地址或后续页失败，不用不完整目录或旧手动仓库伪装成功', async () => {
  const cases = [
    () => organizationRows(100),
    () => [{ id: 1, full_name: 'other/repo' }],
    () => [{ full_name: 'team/repo?access_token=never' }],
    () => [{ full_name: 'team/repo', repo_type: 'model' }],
    () => ({ message: 'bad-format' }),
    page => { if (page === 1) return organizationRows(100); throw new Error('page2-private-error') }
  ]
  for (const pageResult of cases) {
    const calls = []
    const data = await createDashboardGitcode({ json: async url => {
      calls.push(url)
      return pageResult(Number(new URL(url).searchParams.get('page')))
    } })({ ...organizationConfig, DASHBOARD_GITCODE_REPOS: 'team/old-manual' })
    assert.equal(data.organization.unavailable, true)
    assert.equal(data.organization.includedCount, undefined)
    assert.equal(data.sources.length, 0)
    assert(!calls.some(url => url.includes('/repos/team/')))
    assert(!JSON.stringify(data).includes('page2-private-error'))
  }
})

test('组织目录缓存自动纳入新增仓库、移除离开仓库；目录失败最多回退一天并保留真实更新时间', async () => {
  let clock = instant, stage = 0, lists = 0
  const read = createDashboardGitcode({ now: () => clock, json: async url => {
    if (url.includes('/orgs/')) {
      lists++
      if (stage === 2) throw new Error('list-down')
      return [{ full_name: stage === 0 ? 'team/old' : 'team/new' }]
    }
    return url.includes('/contributors') ? [{ name: 'Author', contributions: 2 }] : { events: [] }
  } })
  assert.equal((await read(organizationConfig)).sources[0].repo, 'team/old')
  await read(organizationConfig)
  assert.equal(lists, 1)
  stage = 1; clock += 11 * 60_000
  const changed = await read(organizationConfig)
  assert.deepEqual(changed.sources.map(source => source.repo), ['team/new'])
  const changedAt = clock
  stage = 2; clock += 11 * 60_000
  const stale = await read(organizationConfig)
  assert.equal(stale.organization.unavailable, true)
  assert.equal(stale.organization.updatedAt, changedAt)
  assert.equal(stale.sources[0].repo, 'team/new')
  clock = changedAt + 24 * 60 * 60_000 + 1
  const expired = await read(organizationConfig)
  assert.equal(expired.sources.length, 0)
  assert.equal(expired.organization.updatedAt, undefined)
})

test('截止时间中止慢请求，剩余仓库明确等待同步，下次轮询继续而非永久只读前几个', async () => {
  let clock = instant, slow = true, active = 0, maximum = 0, aborted = 0
  const read = createDashboardGitcode({ now: () => clock, budgetMs: 30, json: async (url, options) => {
    if (url.includes('/orgs/')) return organizationRows(12)
    active++; maximum = Math.max(maximum, active)
    try {
      if (slow) await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => { aborted++; reject(new Error('aborted')) }, { once: true }))
      return url.includes('/contributors') ? [{ name: 'Author', email: 'same@example.test', contributions: 1 }] : { events: [] }
    } finally { active-- }
  } })
  const partial = await read(organizationConfig)
  assert.equal(partial.sources.length, 12)
  assert.equal(partial.syncing, true)
  assert(partial.sources.some(source => source.pending))
  assert.equal(aborted, 4)
  assert(maximum <= 4)
  slow = false; clock += 30_000
  const next = await read(organizationConfig)
  assert.equal(next.syncing, false)
  assert(next.sources.slice(2).every(source => !source.unavailable))
  clock += 31_000
  const complete = await read(organizationConfig)
  assert.equal(complete.unavailable, false)
  assert.equal(complete.contributors[0].count, 12)
})

test('组织和排除项变化隔离缓存，并发轮询共用一次同步；排除全部保留明确组织空状态', async () => {
  let calls = 0
  const read = createDashboardGitcode({ json: async url => {
    calls++
    if (url.includes('/orgs/')) return [{ full_name: url.includes('/orgs/team/') ? 'team/repo' : 'another/repo' }]
    return url.includes('/contributors') ? [] : { events: [] }
  } })
  await Promise.all([read(organizationConfig), read(organizationConfig), read(organizationConfig)])
  assert.equal(calls, 3)
  const excluded = await read({ ...organizationConfig, DASHBOARD_GITCODE_EXCLUDE_REPOS: 'team/repo' })
  assert.equal(calls, 4)
  assert.equal(excluded.organization.includedCount, 0)
  assert.equal(excluded.organization.excludedCount, 1)
  assert.equal(excluded.unavailable, false)
  const another = await read({ ...organizationConfig, DASHBOARD_GITCODE_ORG: 'another' })
  assert.equal(another.sources[0].repo, 'another/repo')
  assert.equal(calls, 7)
})

test('服务组织模式隔离范围，并把同步取消信号传给上游，GitCode慢响应不拖垮飞书任务', async () => {
  let aborted = 0
  const service = createDashboardService({ fetcher: async (url, options) => {
    if (String(url).includes('open.feishu.cn')) return Response.json(String(url).includes('/auth/')
      ? { code: 0, tenant_access_token: 'test-tenant' } : { code: 0, data: { items: [], has_more: false } })
    if (String(url).includes('/orgs/')) return Response.json(organizationRows(4))
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => { aborted++; reject(new Error('slow-upstream')) }, { once: true }))
  } })
  const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test', FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', ...organizationConfig }
  const started = Date.now()
  const result = await service({ request: new Request('https://example.test/api/dashboard'), env })
  assert.equal(result.status, 200)
  assert(Date.now() - started < 9500)
  const body = await result.json()
  assert.deepEqual(body.tasks, [])
  assert.equal(body.development.sources.length, 4)
  assert.equal(body.development.syncing, true)
  assert.equal(aborted, 4)
  const excluded = await (await service({ request: new Request('https://example.test/api/dashboard'), env: { ...env, DASHBOARD_GITCODE_EXCLUDE_REPOS: organizationRows(4).map(row => row.full_name).join(',') } })).json()
  assert.equal(excluded.development.sources.length, 0)
})

test('缓存到期但尚未轮到刷新时，保留上次结果并明确等待同步', async () => {
  let clock = instant, slow = false
  const read = createDashboardGitcode({ now: () => clock, budgetMs: 25, json: async (url, options) => {
    if (url.includes('/orgs/')) return organizationRows(6)
    if (slow) await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    return url.includes('/contributors') ? [{ name: 'Author', email: 'same@example.test', contributions: 1 }] : { events: [] }
  } })
  const first = await read(organizationConfig)
  assert.equal(first.syncing, false)
  slow = true; clock += 11 * 60_000
  const partial = await read(organizationConfig)
  assert.equal(partial.contributors[0].count, 6)
  assert.equal(partial.syncing, true)
  assert(partial.sources.slice(2).every(source => source.pending && source.updatedAt === instant))
})

test('真实接入诊断只返回HTTP状态与固定错误码，不返回凭证或上游错误正文', async () => {
  const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test',
    FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_ORG: 'team', DASHBOARD_GITCODE_TOKEN: 'diagnostic-secret-test-only' }
  for (const status of [401, 403, 429, 502]) {
    const service = createDashboardService({ fetcher: async url => String(url).includes('open.feishu.cn')
      ? Response.json(String(url).includes('/auth/') ? { code: 0, tenant_access_token: 'test-tenant' } : { code: 0, data: { items: [], has_more: false } })
      : new Response('private upstream body diagnostic-secret-test-only', { status }) })
    const response = await service({ request: new Request('https://example.test/api/dashboard'), env })
    const data = await response.json()
    assert.equal(response.status, 200)
    assert.deepEqual(data.tasks, [])
    assert.equal(data.development.organization.authenticated, true)
    assert.equal(data.development.organization.reason, `HTTP_${status}`)
    assert(!JSON.stringify(data).includes('diagnostic-secret-test-only'))
    assert(!JSON.stringify(data).includes('private upstream body'))
  }
  const read = createDashboardGitcode({ json: async () => { throw new Error('private error text diagnostic-secret-test-only') } })
  const data = await read({ DASHBOARD_GITCODE_ORG: 'team' })
  assert.equal(data.organization.authenticated, false)
  assert.equal(data.organization.reason, 'READ_FAILED')
  assert(!JSON.stringify(data).includes('private error text'))
  const invalid = await createDashboardGitcode({ json: async () => ({ unexpected: true }) })(env)
  assert.equal(invalid.organization.reason, 'INVALID_ORGANIZATION_REPOS')
})

test('联调区分重定向、非JSON、请求头和传输异常，禁止跟随重定向转发凭证', async () => {
  const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test',
    FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_ORG: 'team', DASHBOARD_GITCODE_TOKEN: 'diagnostic-secret-test-only' }
  for (const [result, reason] of [
    [() => new Response('', { status: 301, headers: { Location: 'https://different.example.test/' } }), 'HTTP_301'],
    [() => new Response('<html>private error body</html>'), 'INVALID_JSON_RESPONSE'],
    [() => { throw new TypeError('invalid header diagnostic-secret-test-only') }, 'INVALID_REQUEST_HEADERS'],
    [() => { throw new TypeError('fetch failed diagnostic-secret-test-only') }, 'UPSTREAM_FETCH_FAILED']
  ]) {
    let calls = 0
    const service = createDashboardService({ fetcher: async (url, options) => {
      if (String(url).includes('open.feishu.cn')) return Response.json(String(url).includes('/auth/')
        ? { code: 0, tenant_access_token: 'test-tenant' } : { code: 0, data: { items: [], has_more: false } })
      calls++
      assert.equal(new URL(url).origin, 'https://api.gitcode.com')
      assert.equal(options.redirect, 'manual')
      return result()
    } })
    const response = await service({ request: new Request('https://example.test/api/dashboard'), env })
    const data = await response.json()
    assert.equal(response.status, 200)
    assert.equal(calls, 1)
    assert.equal(data.development.organization.reason, reason)
    assert(!JSON.stringify(data).includes('diagnostic-secret-test-only'))
    assert(!JSON.stringify(data).includes('private error body'))
  }
  const data = await createDashboardGitcode({ json: async () => { throw new Error('must not fetch') } })({ ...env, DASHBOARD_GITCODE_TOKEN: 'secret\n' })
  assert.equal(data.organization.reason, 'INVALID_TOKEN_FORMAT')
})

test('精简边缘运行时无需AbortSignal事件监听，父信号直达请求且预算仍能结束慢读取', async () => {
  const Original = globalThis.AbortController
  const originalClearTimeout = globalThis.clearTimeout
  let aborted = 0
  class MinimalController {
    signal = { aborted: false }
    abort() { this.signal.aborted = true; aborted++ }
  }
  globalThis.AbortController = MinimalController
  globalThis.clearTimeout = id => {
    if (id === undefined) throw new TypeError('timer id must be defined')
    return originalClearTimeout(id)
  }
  try {
    const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test',
      FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_ORG: 'team' }
    const signals = []
    const service = createDashboardService({ fetcher: async (url, options) => {
      if (String(url).includes('open.feishu.cn')) return Response.json(String(url).includes('/auth/')
        ? { code: 0, tenant_access_token: 'test-tenant' } : { code: 0, data: { items: [], has_more: false } })
      signals.push(options.signal)
      return Response.json(String(url).includes('/orgs/') ? [{ full_name: 'team/robot' }]
        : String(url).includes('/contributors') ? [{ name: 'Author', contributions: 2 }] : { events: [] })
    } })
    const data = await (await service({ request: new Request('https://example.test/api/dashboard'), env })).json()
    assert.equal(data.development.unavailable, false)
    assert.equal(data.development.contributors[0].count, 2)
    assert.equal(signals.length, 3)
    assert(signals.every(signal => signal === signals[0]))
    const read = createDashboardGitcode({ budgetMs: 20, json: async () => new Promise(() => {}) })
    const start = Date.now()
    const failed = await read(env)
    assert(Date.now() - start < 1000)
    assert.equal(failed.organization.reason, 'SYNC_BUDGET_EXCEEDED')
    assert.equal(aborted, 1)
  } finally { globalThis.AbortController = Original; globalThis.clearTimeout = originalClearTimeout }
})

test('兼容字符串HTTP状态且不依赖ok或自定义Error属性，区分不透明响应与目录解析阶段', async () => {
  const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test',
    FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_ORG: 'team' }
  for (const [status, reason] of [['403', 'HTTP_403'], [0, 'OPAQUE_REDIRECT']]) {
    const service = createDashboardService({ fetcher: async url => String(url).includes('open.feishu.cn')
      ? { status: '200', json: async () => String(url).includes('/auth/') ? { code: 0, tenant_access_token: 'test-tenant' } : { code: 0, data: { items: [], has_more: false } } }
      : { status, type: 'opaqueredirect' } })
    const data = await (await service({ request: new Request('https://example.test/api/dashboard'), env })).json()
    assert.deepEqual(data.tasks, [])
    assert.equal(data.development.organization.reason, reason)
    assert.equal(data.development.organization.failureStage, 'REQUEST')
  }
  const invalid = await createDashboardGitcode({ json: async () => [{ full_name: 'team/invalid path' }] })(env)
  assert.equal(invalid.organization.reason, 'INVALID_GITCODE_REPOS')
  assert.equal(invalid.organization.failureStage, 'PARSE')
})

test('组织接口以namespace.path和path定位仓库，展示full_name不作URL，结构化路径不可跨组织或降级绕过校验', async () => {
  const env = { DASHBOARD_GITCODE_ORG: 'team' }
  const read = createDashboardGitcode({ json: async url => url.includes('/orgs/')
    ? [{ id: 1, full_name: '战队 / 项目展示名称', namespace: { path: 'team' }, path: 'robot', fork: false },
      { id: 2, full_name: 'https://gitcode.com/team/another', namespace: { path: 'team' }, path: 'another', fork: true }]
    : url.includes('/contributors') ? [{ name: 'Author', contributions: 3 }] : { events: [] } })
  const data = await read(env)
  assert.equal(data.unavailable, false)
  assert.equal(data.organization.includedCount, 2)
  assert.deepEqual(data.sources.map(source => source.repo), ['team/another', 'team/robot'])
  assert(data.sources.every(source => source.href === `https://gitcode.com/${source.repo}`))
  for (const row of [
    { full_name: 'team/safe', namespace: { path: 'foreign' }, path: 'robot' },
    { full_name: 'team/safe', namespace: { path: 'team' }, path: '../robot' },
    { full_name: 'team/safe', path: 'robot' }
  ]) {
    const failed = await createDashboardGitcode({ json: async () => [row] })(env)
    assert.equal(failed.organization.unavailable, true)
    assert.equal(failed.organization.failureStage, 'PARSE')
    assert.equal(failed.sources.length, 0)
  }
})

test('真实动态优先中文显示名与可信公开账号，opened不译作创建，并提供逐仓库可核对的作者贡献合计', async () => {
  const base = { DASHBOARD_GITCODE_REPOS: 'team/robot' }
  const event = { action_name: 'opened', created_at: at, author: { username: 'internal-old', name: 'internal-name', name_cn: '中文昵称', web_url: 'https://gitcode.com/public-login', email: 'private@example.test' } }
  const json = async url => url.includes('/contributors') ? [{ name: 'Author One', contributions: 3 }, { name: 'Author Two', contributions: 2 }] : { events: [event] }
  const data = await createDashboardGitcode({ now: () => instant, json })(base)
  assert.equal(data.events[0].actor, '中文昵称')
  assert.equal(data.events[0].action, '打开了事项')
  assert.equal(data.sources[0].authorContributions, 5)
  assert.equal(data.sources[0].authorCount, 2)
  assert.equal(data.sources[0].eventCount, 1)
  const mapped = await createDashboardGitcode({ now: () => instant, json })({ ...base, DASHBOARD_GITCODE_PEOPLE: JSON.stringify([{ name: '示例成员甲', accounts: ['login:public-login'] }]) })
  assert.equal(mapped.events[0].actor, '示例成员甲')
  for (const web_url of ['https://outside.example.test/public-login', 'https://user:pass@gitcode.com/public-login', 'https://gitcode.com/public-login?token=private']) {
    const invalid = await createDashboardGitcode({ now: () => instant, json: async url => url.includes('/contributors') ? [] : { events: [{ ...event, author: { ...event.author, web_url } }] } })({ ...base, DASHBOARD_GITCODE_PEOPLE: JSON.stringify([{ name: '示例成员甲', accounts: ['login:public-login'] }]) })
    assert.equal(invalid.events[0].actor, '中文昵称')
    assert(!JSON.stringify(invalid).includes('private@example.test'))
  }
})

function sharedGitcodeKv() {
  const values = new Map()
  return {
    values,
    get: async key => values.get(key) ?? null,
    put: async (key, value) => {
      assert.match(key, /^[a-z0-9_]{1,512}$/i)
      values.set(key, value)
    }
  }
}

test('绑定KV后看板先返回飞书和快照，慢GitCode留在waitUntil', async () => {
  const kv = sharedGitcodeKv(), jobs = []
  let finishRequest, gitcodeFinished = false
  const pendingUpstream = new Promise(resolve => { finishRequest = resolve })
  const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test',
    FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_REPOS: 'team/robot' }
  const service = createDashboardService({ now: () => instant, fetcher: async url => {
    if (url.includes('open.feishu.cn')) return Response.json(url.includes('/auth/')
      ? { code: 0, tenant_access_token: 'test-tenant' }
      : { code: 0, data: { items: [], has_more: false } })
    await pendingUpstream
    gitcodeFinished = true
    return Response.json(url.includes('/contributors') ? [{ name: 'Author', contributions: 5 }] : { events: [] })
  } })
  const context = { request: new Request('https://example.test/api/dashboard'), env, waitUntil(promise) { jobs.push(promise) } }
  try {
    const first = await (await service(context, kv)).json()
    assert.deepEqual(first.tasks, [])
    assert.equal(first.development.sources[0].contributionsStatus, 'pending')
    assert.equal(first.development.sources[0].eventsStatus, 'pending')
    assert.equal(first.development.contributionCoverage, 0)
    assert.equal(gitcodeFinished, false)
    await service(context, kv)
    assert.equal(jobs.length, 1)
  } finally { finishRequest() }
  await jobs[0]
  const second = await (await service(context, kv)).json()
  assert.equal(second.development.contributionCoverage, 1)
  assert.equal(second.development.contributors[0].count, 5)
  assert.equal(second.development.sources[0].eventsStatus, 'synced')
  assert.equal(jobs.length, 1)
})

test('多个新实例从KV接续几十个仓库，单项失败仍统计贡献且不存原始邮箱', async () => {
  const kv = sharedGitcodeKv(), jobs = [], calls = []
  let time = instant
  const rows = organizationRows(32)
  const json = async url => {
    calls.push(url)
    if (url.includes('/orgs/')) return rows
    if (url.endsWith('/contributors?type=authors')) return [{ name: 'Author', email: 'private@example.test', contributions: 5 }]
    if (url.includes('/repo-000/')) throw new Error('UPSTREAM_HTTP_403')
    return { events: [] }
  }
  const poll = (env = organizationConfig) => createDashboardGitcode({ json, now: () => time, maxRequests: 8 })(env,
    { kv, waitUntil: promise => jobs.push(promise) })
  assert.equal((await poll()).organization.includedCount, undefined)
  await jobs.pop()
  time += 30_000
  const partial = await poll()
  assert.equal(partial.contributionCoverage, 4)
  assert.equal(partial.sources[0].contributionsStatus, 'synced')
  assert.equal(partial.sources[0].eventsStatus, 'failed')
  assert.equal(partial.sources[0].eventsReason, 'HTTP_403')
  assert.equal(partial.sources.at(-1).contributionsStatus, 'pending')
  assert.equal(partial.sources.at(-1).contributionsReason, undefined)
  await jobs.pop()
  for (let round = 2; round < 9; round++) {
    time += 30_000
    await poll()
    await jobs.pop()
  }
  time += 30_000
  const complete = await poll()
  assert.equal(complete.contributionCoverage, 32)
  assert.equal(complete.contributors.length, 1)
  assert.equal(complete.contributors[0].count, 160)
  assert.equal(calls.filter(url => url.includes('/orgs/')).length, 1)
  assert.equal(calls.length, 65)
  assert.equal(jobs.length, 0)
  for (const [key, value] of kv.values) {
    assert(!key.includes('org-test-token-only'))
    assert(!value.includes('org-test-token-only'))
    assert(!value.includes('private@example.test'))
  }
  const rotated = await poll({ ...organizationConfig, DASHBOARD_GITCODE_TOKEN: 'new-test-token' })
  assert.equal(rotated.contributionCoverage, 0)
  assert.equal(rotated.organization.includedCount, undefined)
  await jobs.pop()
})

test('目录分页跨批续跑，读取结束前不发布残缺目录', async () => {
  const kv = sharedGitcodeKv(), jobs = [], pages = []
  let time = instant
  const rows = organizationRows(105)
  const poll = () => createDashboardGitcode({ now: () => time, maxRequests: 1, json: async url => {
    if (!url.includes('/orgs/')) return []
    const page = Number(new URL(url).searchParams.get('page'))
    pages.push(page)
    return rows.slice((page - 1) * 100, page * 100)
  } })(organizationConfig, { kv, waitUntil: promise => jobs.push(promise) })
  assert.equal((await poll()).organization.includedCount, undefined)
  await jobs.pop()
  time += 30_000
  assert.equal((await poll()).organization.includedCount, undefined)
  await jobs.pop()
  time += 30_000
  assert.equal((await poll()).organization.includedCount, 105)
  await jobs.pop()
  assert.deepEqual(pages, [1, 2])
})

test('单请求超时后保留旧贡献，批次末尾剩余任务不记作接口失败', async () => {
  const kv = sharedGitcodeKv(), jobs = []
  let time = instant, elapsed = 0
  const env = { ...organizationConfig, DASHBOARD_GITCODE_ORG: '', DASHBOARD_GITCODE_REPOS: 'team/one,team/two' }
  const options = { kv, waitUntil: promise => jobs.push(promise) }
  const initial = createDashboardGitcode({ now: () => time, json: async url => url.includes('/events') ? { events: [] } : [{ name: 'Author', contributions: 5 }] })
  await initial(env, options)
  await jobs.pop()
  time += 10 * 60_000
  const retried = createDashboardGitcode({ now: () => time, budgetMs: 200, requestTimeoutMs: 25, elapsedNow: () => elapsed, concurrency: 1,
    json: async (url, { signal }) => {
      assert(url.includes('/team/one/contributors'))
      elapsed = 190
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    }
  })
  await retried(env, options)
  await jobs.pop()
  const result = await retried(env, options)
  assert.equal(result.sources[0].contributionsStatus, 'stale')
  assert.equal(result.sources[0].contributionsReason, 'GITCODE_REQUEST_TIMEOUT')
  assert.equal(result.sources[0].contributionsUpdatedAt, instant)
  assert.equal(result.sources[0].eventsStatus, 'stale')
  assert.equal(result.sources[0].eventsReason, undefined)
  assert.equal(result.contributionCoverage, 2)
  assert.equal(jobs.length, 0)
})

test('429按Retry-After暂缓整个令牌的后续批次', async () => {
  const kv = sharedGitcodeKv(), jobs = []
  let time = instant, gitcodeCalls = 0
  const env = { DASHBOARD_ENABLED: 'true', DASHBOARD_PUBLIC: 'true', FEISHU_APP_ID: 'test', FEISHU_APP_SECRET: 'test',
    FEISHU_BITABLE_APP_TOKEN: 'test', FEISHU_BITABLE_TABLE_ID: 'test', DASHBOARD_GITCODE_REPOS: 'team/robot' }
  const service = createDashboardService({ now: () => time, gitcodeOptions: { concurrency: 1 }, fetcher: async url => {
    if (url.includes('open.feishu.cn')) return Response.json(url.includes('/auth/')
      ? { code: 0, tenant_access_token: 'test-tenant' }
      : { code: 0, data: { items: [], has_more: false } })
    gitcodeCalls++
    return new Response(null, { status: 429, headers: { 'Retry-After': '120' } })
  } })
  const context = { request: new Request('https://example.test/api/dashboard'), env, waitUntil: promise => jobs.push(promise) }
  await service(context, kv)
  await jobs.pop()
  time += 90_000
  const during = await (await service(context, kv)).json()
  assert.equal(gitcodeCalls, 1)
  assert.equal(jobs.length, 0)
  assert.equal(during.development.sources[0].contributionsReason, 'HTTP_429')
  assert.equal(during.development.sources[0].eventsStatus, 'pending')
  time += 30_000
  await service(context, kv)
  await jobs.pop()
  assert.equal(gitcodeCalls, 2)
})

test('另一个函数实例已保存进度时，慢批次不会用旧底稿覆盖KV', async () => {
  const kv = sharedGitcodeKv(), jobs = []
  const options = { kv, waitUntil: promise => jobs.push(promise) }
  const env = { ...organizationConfig, DASHBOARD_GITCODE_ORG: '', DASHBOARD_GITCODE_REPOS: 'team/one' }
  let release
  const gate = new Promise(resolve => { release = resolve })
  const slow = createDashboardGitcode({ now: () => instant, json: async url => {
    await gate
    return url.includes('/events') ? { events: [] } : [{ name: 'Author', contributions: 1 }]
  } })
  const fast = createDashboardGitcode({ now: () => instant + 1, json: async url =>
    url.includes('/events') ? { events: [] } : [{ name: 'Author', contributions: 2 }]
  })
  try {
    await slow(env, options)
    await fast(env, options)
    await jobs[1]
  } finally { release() }
  await jobs[0]
  const result = await fast(env, options)
  assert.equal(result.syncMode, 'kv')
  assert.equal(result.contributors[0].count, 2)
})

test('KV读取临时失败仍展示未过期旧值，超过24小时后去掉旧值', async () => {
  const kv = sharedGitcodeKv(), jobs = []
  const options = { kv, waitUntil: promise => jobs.push(promise) }
  const env = { DASHBOARD_GITCODE_REPOS: 'team/one' }
  let time = instant
  const read = createDashboardGitcode({ now: () => time, json: async url =>
    url.includes('/events') ? { events: [] } : [{ name: 'Author', contributions: 5 }]
  })
  await read(env, options)
  await jobs.pop()
  kv.get = async () => { throw new Error('KV_UNAVAILABLE') }
  const cached = await read(env, options)
  assert.equal(cached.cacheUnavailable, true)
  assert.equal(cached.contributors[0].count, 5)
  assert.equal(jobs.length, 0)
  time += 24 * 60 * 60_000 + 1
  const expired = await read(env, options)
  assert.equal(expired.contributionCoverage, 0)
  assert.deepEqual(expired.contributors, [])
  assert.equal(expired.sources[0].contributionsUpdatedAt, undefined)
})
