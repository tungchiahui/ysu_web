<script setup lang="ts">
import type { NuxtError } from '#app'
const props = defineProps<{ error: NuxtError }>()
const missing = computed(() => props.error.statusCode === 404)
const offline = ref(false)
onMounted(() => { offline.value = !navigator.onLine })
const retry = () => window.location.reload()
</script>

<template>
  <main class="page-hero">
    <div>
      <p class="eyebrow">{{ error.statusCode }}</p>
      <h1>{{ missing ? '页面不存在' : offline ? '网络已断开' : '页面暂时无法加载' }}</h1>
      <p>{{ missing ? '请检查链接，或从首页查找文章。' : '请检查网络连接后重新加载。' }}</p>
      <button v-if="!missing" class="text-link" type="button" @click="retry">重新加载</button>
      <a class="text-link" href="/">返回首页</a>
    </div>
  </main>
</template>
