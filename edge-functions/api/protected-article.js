import articles from '../../.content-data/protected-articles.mjs'
import { createProtectedArticleHandler } from '../../utils/protected-article-service.mjs'

const handleArticle = createProtectedArticleHandler(articles)

// Pages 扫描 onRequest 入口，再将正文数据打包到函数产物中。
export function onRequest(context) {
  return handleArticle(context)
}
