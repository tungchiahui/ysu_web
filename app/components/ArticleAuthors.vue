<script setup lang="ts">
import { site } from '~/data/site'
import { wikiAuthorProfiles } from '~~/utils/wiki-authors.mjs'

const props = defineProps<{
  names?: string[] | null
  members?: { name: string; image?: string | null }[] | null
  compact?: boolean
  wiki?: boolean
}>()
const profiles = computed(() => wikiAuthorProfiles(props.names ?? [], props.members, site.logo))
</script>

<template>
  <span v-if="profiles.length" class="wiki-authors" :class="{ 'compact-authors': compact }" aria-label="文章作者">
    <span v-if="!compact" class="wiki-authors-label">作者</span>
    <template v-for="author in profiles" :key="author.name">
      <NuxtLink v-if="!compact && (wiki || author.href.startsWith('/team/'))" class="wiki-author" :to="author.href" :aria-label="`查看作者 ${author.name} 的资料`">
        <img :src="author.image" alt="" width="32" height="32" loading="lazy">
        {{ author.name }}
      </NuxtLink>
      <span v-else class="wiki-author">
        <img :src="author.image" alt="" :width="compact ? 24 : 32" :height="compact ? 24 : 32" loading="lazy">
        {{ author.name }}
      </span>
    </template>
  </span>
</template>
