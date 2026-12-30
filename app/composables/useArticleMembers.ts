export function useArticleMembers() {
  return useAsyncData('wiki:author-members', () =>
    queryCollection('members').select('name', 'image').all()
  )
}
