// Prerendering runs on a local origin. Shared URLs must point at the public site.
export const siteOrigin = 'https://ysu.tungchiahui.cn'

export interface SharePage {
  title: string
  description?: string
  type?: 'website' | 'article' | 'profile'
  image?: string | null
  visibility?: string | null
}

export function sharePreview(path: string, page: SharePage, site: { logo: string; description: string }) {
  const url = new URL(siteOrigin)
  url.pathname = path.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/'
  const locked = page.visibility === 'private'
  const text = locked ? '这篇文章需要输入看板口令后阅读。' : page.description?.trim() || site.description
  const chars = Array.from(text.replace(/\s+/g, ' '))
  const description = chars.length > 120 ? chars.slice(0, 119).join('') + '…' : chars.join('')
  const cover = !locked && page.image?.startsWith('/images/') ? page.image : site.logo
  return {
    title: page.title,
    description,
    type: page.type || 'website',
    url: url.href,
    image: new URL(cover, siteOrigin).href,
    card: cover === site.logo ? 'summary' : 'summary_large_image'
  }
}
