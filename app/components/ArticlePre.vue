<script setup lang="ts">
defineOptions({ inheritAttrs: false })
const props = defineProps<{
  language?: string
  code?: string
  filename?: string
  meta?: string
  highlights?: number[]
}>()
const block = ref<HTMLElement | null>(null)
const label = ref('复制')
let timer: ReturnType<typeof setTimeout> | undefined

async function copyCode() {
  try {
    await navigator.clipboard.writeText(props.code || block.value?.textContent || '')
    label.value = '已复制'
  } catch {
    label.value = '请手动复制'
  }
  clearTimeout(timer)
  timer = setTimeout(() => { label.value = '复制' }, 1800)
}
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div class="article-code">
    <div class="code-toolbar">
      <span class="code-language">{{ language?.toUpperCase() || 'CODE' }}</span>
      <button type="button" class="code-copy-btn" :class="{ copied: label === '已复制' }" aria-live="polite" @click="copyCode">{{ label }}</button>
    </div>
    <pre ref="block" v-bind="$attrs"><slot /></pre>
  </div>
</template>
