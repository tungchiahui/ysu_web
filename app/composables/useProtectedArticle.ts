import { computed, shallowRef, watch, type Ref } from 'vue'

export interface ProtectedArticleContent {
  stem: string
  body: Record<string, unknown>
  summary?: string
}

export function useProtectedArticle<T extends { stem?: string; visibility?: string | null }>(source: Ref<T | null | undefined>) {
  const content = shallowRef<ProtectedArticleContent | null>(null)
  watch(() => source.value?.stem, () => { content.value = null }, { flush: 'sync' })

  const page = computed(() => {
    const item = source.value
    const unlocked = content.value
    return item && unlocked && item.stem === unlocked.stem ? { ...item, ...unlocked } : item
  })
  const locked = computed(() => source.value?.visibility === 'private' && !content.value)
  function unlock(article: ProtectedArticleContent) {
    if (source.value?.stem === article.stem && source.value.visibility === 'private') content.value = article
  }

  return { page, locked, unlock }
}
