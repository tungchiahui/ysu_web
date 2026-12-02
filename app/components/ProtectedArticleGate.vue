<script setup lang="ts">
import type { ProtectedArticleContent } from '~/composables/useProtectedArticle'

const props = defineProps<{ article: string }>()
const emit = defineEmits<{ unlock: [article: ProtectedArticleContent] }>()
const code = ref('')
const pending = ref(false)
const message = ref('')
const fieldId = useId()
let request: AbortController | undefined

async function submit() {
  const value = code.value.trim()
  if (pending.value || !value) return
  code.value = ''
  message.value = ''
  pending.value = true
  const controller = new AbortController()
  request = controller
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const query = new URLSearchParams({ article: props.article })
    const response = await fetch(`/api/protected-article?${query}`, {
      headers: { Authorization: `Bearer ${value}` }, cache: 'no-store', redirect: 'error', signal: controller.signal
    })
    if (response.status === 401) {
      message.value = '口令不正确，请重试。'
      return
    }
    if (!response.ok) throw new Error('ARTICLE_UNAVAILABLE')
    const article: ProtectedArticleContent = await response.json()
    if (article.stem !== props.article || !article.body) throw new Error('ARTICLE_UNAVAILABLE')
    emit('unlock', article)
  } catch {
    message.value = '暂时无法读取文章，请稍后重试。'
  } finally {
    clearTimeout(timeout)
    pending.value = false
    request = undefined
  }
}

onBeforeUnmount(() => request?.abort())
</script>

<template>
  <form class="protected-article-form" @submit.prevent="submit">
    <label :for="fieldId">输入看板口令以阅读正文</label>
    <div class="protected-article-fields">
      <input :id="fieldId" v-model="code" type="password" maxlength="128" autocomplete="current-password" required :disabled="pending">
      <button type="submit" class="button primary" :disabled="pending">{{ pending ? '验证中…' : '解锁文章' }}</button>
    </div>
    <p v-if="message" role="alert">{{ message }}</p>
  </form>
</template>

<style scoped>
.protected-article-form {
  display: grid;
  gap: 12px;
  margin: 24px 0;
}
.protected-article-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.protected-article-fields input {
  flex: 0 1 18rem;
  width: 100%;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 0 12px;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}
.protected-article-form p {
  margin: 0;
}
</style>
