import { access, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { siteOrigin } from '../utils/share-preview.ts'

export async function prepareShareOutput(publicDir) {
  const pages = (await readdir(publicDir, { recursive: true }))
    .filter(file => /(^|[/\\])index\.html$/.test(file))
  // Nitro writes a bare meta refresh for /docs. Preserve it for browsers and
  // include the Wiki preview for unfurlers that only inspect the first response.
  const wiki = await readFile(join(publicDir, 'wiki/index.html'), 'utf8')
  const tags = wiki.split('</head>', 1)[0].match(/<title>.*?<\/title>|<meta (?:property="og:|name="(?:twitter:|description"))[^>]*>|<link rel="canonical"[^>]*>/g)
  const images = new Set()
  for (const file of pages) {
    const target = join(publicDir, file)
    let html = await readFile(target, 'utf8')
    if (file.replaceAll('\\', '/') === 'docs/index.html' && !html.includes('property="og:title"')) {
      html = html.replace('<head>', () => '<head><meta charset="utf-8">' + tags.join(''))
      await writeFile(target, html)
    }
    const head = html.split('</head>', 1)[0]
    for (const field of ['title', 'description', 'url', 'image', 'type']) {
      const matches = head.match(new RegExp(`<meta property="og:${field}" content="[^"]+"`, 'g'))
      if (matches?.length !== 1) throw new Error(`${file} 缺少或重复分享字段 og:${field}`)
    }
    const image = new URL(head.match(/<meta property="og:image" content="([^"]+)"/)[1])
    if (image.origin !== siteOrigin || !image.pathname.startsWith('/images/')) {
      throw new Error(`${file} 的缩略图应使用官网图片的完整地址`)
    }
    images.add(decodeURIComponent(image.pathname))
  }
  for (const image of images) await access(join(publicDir, image))
  console.log(`分享预览检查通过，已核对 ${pages.length} 个页面和 ${images.size} 张缩略图。`)
}
