import { site } from '~/data/site'
import { sharePreview, type SharePage } from '~~/utils/share-preview'

export function useShareHead(input: SharePage | (() => SharePage)) {
  const route = useRoute()
  useHead(() => {
    const share = sharePreview(route.path, toValue(input), site)
    return {
      title: share.title,
      link: [{ rel: 'canonical', href: share.url, tagPriority: 15 }],
      // Put previews ahead of inline styles, even on the large dashboard page.
      meta: [
        { name: 'description', content: share.description },
        { property: 'og:title', content: share.title },
        { property: 'og:description', content: share.description },
        { property: 'og:type', content: share.type },
        { property: 'og:url', content: share.url },
        { property: 'og:image', content: share.image },
        { property: 'og:site_name', content: site.fullName },
        { property: 'og:locale', content: 'zh_CN' },
        { name: 'twitter:card', content: share.card },
        { name: 'twitter:title', content: share.title },
        { name: 'twitter:description', content: share.description },
        { name: 'twitter:image', content: share.image }
      ].map(tag => ({ ...tag, tagPriority: 15 }))
    }
  })
}
