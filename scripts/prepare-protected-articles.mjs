import { promises as fs } from 'node:fs'
import path from 'node:path'
import { z } from '@nuxt/content'
import { createMarkdownParser } from '@nuxtjs/mdc/runtime'
import { parseDocument, stringify } from 'yaml'
import { newsFrontmatterFields, getNewsContentMeta } from '../utils/news-content-meta.mjs'
import { wikiFrontmatterFields } from '../utils/wiki-authors.mjs'
import remarkWikiLinks from '../utils/remark-wiki-links.ts'

export async function prepareProtectedArticles(contentDir, dataDir) {
  const schemas = {
    wiki: z.object(wikiFrontmatterFields(z)).strict(),
    news: z.object(newsFrontmatterFields(z)).strict()
  }
  const records = new Map()
  let parseMarkdown

  async function processDirectory(dir, collection) {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const filename = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await processDirectory(filename, collection)
        continue
      }
      if (!entry.name.endsWith('.md')) continue
      const relative = path.relative(contentDir, filename).split(path.sep).join('/')
      if (!entry.isFile()) throw new Error(`${relative}: 文章必须是 Markdown 文件`)
      const source = await fs.readFile(filename, 'utf8')
      const match = source.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
      if (!match) throw new Error(`${relative}: 缺少 YAML frontmatter`)
      const document = parseDocument(match[1], { uniqueKeys: true })
      if (document.errors.length) throw new Error(`${relative}: YAML frontmatter 格式错误`)
      const validated = schemas[collection].safeParse(document.toJS())
      if (!validated.success) {
        const fields = validated.error.issues.map(issue => issue.path.join('.') || 'frontmatter').join('、')
        throw new Error(`${relative}: ${fields} 不符合文章规范（visibility 只接受 public 或 private）`)
      }
      const { title, authors, visibility } = validated.data
      if (visibility !== 'private') continue

      const stem = relative.slice(0, -'.md'.length)
      parseMarkdown ||= await createMarkdownParser({
        contentHeading: false,
        remark: { plugins: { 'wiki-links': { instance: remarkWikiLinks, options: { contentDir } } } }
      })
      const parsed = await parseMarkdown(source.slice(match[0].length).replace(/\r\n/g, '\n'), { fileOptions: { path: relative } })
      const article = { body: { ...parsed.body, toc: parsed.toc } }
      if (collection === 'news') article.summary = getNewsContentMeta(stem, source).summary
      records.set(stem, article)

      // 保留公开目录需要的字段，正文不进入 Nuxt Content 集合及其客户端数据库。
      const metadata = { title, ...(authors ? { authors } : {}), visibility }
      await fs.writeFile(filename, `---\n${stringify(metadata)}---\n`)
    }
  }

  for (const collection of Object.keys(schemas)) {
    await processDirectory(path.join(contentDir, collection), collection)
  }
  await fs.writeFile(path.join(dataDir, 'protected-articles.mjs'), `export default new Map(${JSON.stringify([...records])})\n`)
}
