import { articleDataKey } from '~~/utils/article-routes'

export default defineNuxtPlugin({
  name: 'article-navigation',
  enforce: 'post',
  setup(app) {
    if (import.meta.dev) return
    const router = useRouter()
    let navigation = 0
    router.beforeEach(() => { navigation++ })

    // Nuxt's payload guard leaves static.data unchanged when the response fails.
    // Retry once with a fresh URL. Direct loads have their data embedded in HTML.
    router.beforeResolve(async (to, from) => {
      if (app.isHydrating || to.path === from.path) return
      const key = articleDataKey(to.path)
      if (!key || app.static.data[key] != null) return

      const current = navigation
      const retry = await loadPayload(to.path, { fresh: true }).catch(() => null)
      if (current !== navigation) return false
      if (retry?.data?.[key] != null) {
        Object.assign(app.static.data, retry.data)
        return
      }
      window.location.assign(to.fullPath)
      return false
    })
  }
})
