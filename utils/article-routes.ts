// Keep the generated payload check and navigation recovery in sync with useAsyncData.
export function articleDataKey(path: string) {
  const route = path.replace(/\/$/, '')
  if (route === '/wiki') return 'wiki-list-meta'
  if (route === '/news') return 'news:list'
  if (route.startsWith('/wiki/')) return `wiki-page-${route}`
  if (route.startsWith('/news/')) return `news:${route.slice(6)}`
}
