<script setup lang="ts">
import { site } from '~/data/site'
definePageMeta({ key: route => route.path })
type NewsItem = Record<string, any>

const route = useRoute()
const slug = decodeURIComponent(String(route.params.slug ?? ''))
const newsPath = `/news/${slug}`

const { data: article, error } = await useAsyncData<NewsItem | null>(`news:${slug}`, () =>
  queryCollection('news').path(newsPath).first() as Promise<NewsItem | null>
)
const { page, locked, unlock } = useProtectedArticle(article)

if (error.value) throw error.value
if (!page.value) {
  throw createError({
    statusCode: 404,
    statusMessage: '新闻不存在'
  })
}

const { data: authorMembers } = await useArticleMembers()

useShareHead(() => ({
  title: `${article.value?.title || '新闻'} | ${site.shortName}`,
  type: 'article',
  description: article.value?.summary || article.value?.description,
  image: article.value?.image,
  visibility: article.value?.visibility
}))

const formatDate = (value: unknown) => {
  const text = String(value ?? '')
  if (!text) return '未标注日期'

  return text.replace(/-/g, '.')
}

</script>

<template>
  <main v-if="page">
    <section class="page-hero news-hero">
      <div>
        <h1>{{ page.title }}</h1>
      </div>
    </section>

    <article class="news-detail">
      <div class="news-detail-meta">
        <time :datetime="page.date">{{ formatDate(page.date) }}</time>
        <ArticleAuthors :names="page.authors" :members="authorMembers" />
      </div>

      <ProtectedArticleGate v-if="locked" :article="page.stem" @unlock="unlock" />
      <ArticleBody v-else :page="page" />

      <NuxtLink class="text-link" to="/news">返回新闻列表</NuxtLink>
    </article>
  </main>
</template>
