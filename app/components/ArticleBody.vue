<script setup lang="ts">
import mediumZoom from 'medium-zoom'
import ArticlePre from './ArticlePre.vue'
import ArticleTable from './ArticleTable.vue'

defineProps<{ page: Record<string, unknown> }>()
const emit = defineEmits<{ ready: [element: HTMLElement] }>()
const root = ref<HTMLElement | null>(null)
const components = { pre: ArticlePre, table: ArticleTable }
let zoom: ReturnType<typeof mediumZoom> | undefined

useWikiContentReady(root, () => {
  const element = root.value
  if (!element) return
  zoom?.detach()
  zoom = mediumZoom(element.querySelectorAll('img'), {
    margin: 24,
    background: 'rgba(0, 0, 0, 0.8)',
    scrollOffset: 0
  })
  emit('ready', element)
})
onBeforeUnmount(() => zoom?.detach())
</script>

<template>
  <div ref="root" class="article-body">
    <ContentRenderer :value="page" :components="components" />
  </div>
</template>
