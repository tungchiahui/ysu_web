import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { prepareProtectedArticles } from '../scripts/prepare-protected-articles.mjs'
import { createProtectedArticleHandler } from '../utils/protected-article-service.mjs'

async function fixture(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ysu-protected-articles-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const content = path.join(root, 'content'), data = path.join(root, '.content-data')
  await Promise.all(['wiki', 'news'].map(dir => fs.mkdir(path.join(content, dir), { recursive: true })))
  await fs.mkdir(data)
  for (const [name, source] of Object.entries(files)) {
    const file = path.join(content, name)
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, source)
  }
  return { content, data }
}

test('私有 Wiki 和新闻的公开镜像保留标题和作者，原正文只进入函数模块', async t => {
  const tutorial = 'wiki/2026-12-02-测试'
  const chapter = `${tutorial}/0001-受限章节.md`
  const news = 'news/2026-12-02-private-news.md'
  const publicWiki = '---\ntitle: 普通教程\n---\n\n公开正文。\n'
  const publicNews = '---\ntitle: 公开新闻\nvisibility: public\n---\n\n公开正文。\n'
  const { content, data } = await fixture(t, {
    [`${tutorial}/index.md`]: publicWiki,
    [chapter]: '---\ntitle: 可见的章节标题\nauthors: [队员]\nvisibility: private\n---\n\n## 私有正文标记\n\n[回首页](index.md) · [公开附件](/files/manual.pdf)\n',
    [news]: '---\ntitle: 可见的新闻标题\nvisibility: private\n---\n\nINTERNALARTICLESUMMARY\n',
    'news/2026-12-01-public-news.md': publicNews
  })
  await prepareProtectedArticles(content, data)
  assert.equal(await fs.readFile(path.join(content, `${tutorial}/index.md`), 'utf8'), publicWiki)
  assert.equal(await fs.readFile(path.join(content, 'news/2026-12-01-public-news.md'), 'utf8'), publicNews)
  assert.match(await fs.readFile(path.join(content, chapter), 'utf8'), /^---\ntitle: 可见的章节标题\nauthors:\n  - 队员\nvisibility: private\n---\n$/)
  assert.match(await fs.readFile(path.join(content, news), 'utf8'), /^---\ntitle: 可见的新闻标题\nvisibility: private\n---\n$/)
  const { default: protectedArticles } = await import(pathToFileURL(path.join(data, 'protected-articles.mjs')).href)
  const wikiBody = protectedArticles.get(chapter.slice(0, -3)).body
  assert.match(JSON.stringify(wikiBody), /私有正文标记/)
  assert.match(JSON.stringify(wikiBody), /\/wiki\/2026-12-02-ce-shi/)
  assert.match(JSON.stringify(wikiBody), /\/files\/manual\.pdf/)
  assert.equal(wikiBody.toc.links[0].text, '私有正文标记')
  assert.equal(protectedArticles.get(news.slice(0, -3)).summary, 'INTERNALARTICLESUMMARY')
  assert.equal(protectedArticles.size, 2)
})

test('文章 visibility 拼写错误或重复时构建失败', async t => {
  for (const [field, error] of [['visibility: privte', /visibility/], ['visibility: private\nvisibility: public', /YAML frontmatter/]]) {
    const { content, data } = await fixture(t, {
      'news/2026-12-02-invalid.md': `---\ntitle: 示例\n${field}\n---\n正文\n`
    })
    await assert.rejects(prepareProtectedArticles(content, data), error)
    await assert.rejects(fs.access(path.join(data, 'protected-articles.mjs')), { code: 'ENOENT' })
  }
})

test('文章 API 复用看板口令，公开看板开关和 URL 参数都无法解锁正文', async () => {
  const stem = 'wiki/2026-12-02-测试/index'
  const body = { type: 'root', children: [{ type: 'text', value: '仅通过接口返回的测试正文' }] }
  const handle = createProtectedArticleHandler(new Map([[stem, { body }]]))
  const key = 'test-dashboard-code'
  const env = { DASHBOARD_ACCESS_CODE: key, DASHBOARD_PUBLIC: 'true' }
  const fetchArticle = ({ auth, code = env, method = 'GET', article = stem } = {}) => handle({
    request: new Request(`https://example.test/api/protected-article?${new URLSearchParams({ article, password: key })}`, {
      method,
      headers: auth ? { Authorization: `Bearer ${auth}` } : {}
    }),
    env: code
  })

  for (const [options, status] of [[{}, 401], [{ auth: 'wrong' }, 401], [{ code: {} }, 503],
    [{ auth: key, article: 'unknown' }, 404], [{ auth: key, method: 'POST' }, 405]]) {
    const result = await fetchArticle(options)
    assert.equal(result.status, status)
    assert.equal(result.headers.get('Cache-Control'), 'private, no-store')
    assert(!JSON.stringify(await result.json()).includes('测试正文'))
  }
  const unlocked = await fetchArticle({ auth: key })
  assert.equal(unlocked.status, 200)
  assert.equal(unlocked.headers.get('Vary'), 'Authorization')
  assert.deepEqual(await unlocked.json(), { stem, body })
})
