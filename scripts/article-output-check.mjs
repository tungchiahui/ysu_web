import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { siteOrigin } from '../utils/share-preview.ts'
import { articleDataKey } from '../utils/article-routes.ts'

// Read the actual deployment directory, including when EO overrides Nitro's publicDir.
export async function validateArticleOutput(publicDir, articles) {
  const routes = new Set(['/wiki', '/news', ...articles])
  const errors = []
  if (routes.size !== articles.length + 2) errors.push('文章地址重复')
  for (const route of routes) {
    try {
      const dir = join(publicDir, route)
      const html = await readFile(join(dir, 'index.html'), 'utf8')
      const payload = JSON.parse(await readFile(join(dir, '_payload.json'), 'utf8'))
      const key = articleDataKey(route)
      const inline = html.match(/<script\b[^>]*\bid="__NUXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1]
      if (!inline || !JSON.parse(inline).some(item => Object.hasOwn(item ?? {}, key))) {
        errors.push(`${route} 缺少首屏数据`)
      }
      if (!Array.isArray(payload) || !payload.some(item => Object.hasOwn(item ?? {}, key))) {
        errors.push(`${route} 缺少跳转数据`)
      }
      if (route.startsWith('/news/') && !html.includes('class="news-detail"')) {
        errors.push(`${route} 缺少新闻详情`)
      }
      for (const [, href] of html.matchAll(/<a\s[^>]*?\bhref="([^"]+)"/gi)) {
        const url = new URL(href, siteOrigin + route)
        const target = url.pathname.replace(/\/$/, '')
        if (url.origin === siteOrigin && articleDataKey(target) && !routes.has(target)) {
          errors.push(`${route} 引用了不存在的文章 ${target}`)
        }
      }
    } catch (error) {
      errors.push(`${route} 无法读取静态页面或数据 (${error.message})`)
    }
  }
  if (errors.length) throw new Error(`文章产物检查失败\n${errors.join('\n')}`)
  console.log(`文章检查通过，${routes.size} 个页面的首屏、跳转数据及 Wiki 和新闻链接均已核对。`)
}
