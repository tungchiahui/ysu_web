import { hasAccessCode, isAccessCodeConfigured } from './site-access.mjs'

function response(body, status, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Vary': 'Authorization',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      ...extra
    }
  })
}

export function createProtectedArticleHandler(articles) {
  return async ({ request, env = {} }) => {
    if (request.method !== 'GET') return response({ code: 'METHOD_NOT_ALLOWED' }, 405, { Allow: 'GET' })
    const code = env.DASHBOARD_ACCESS_CODE
    if (!isAccessCodeConfigured(code)) return response({ code: 'NOT_CONFIGURED' }, 503)
    if (!await hasAccessCode(request, code)) return response({ code: 'ACCESS_REQUIRED' }, 401)
    const stem = new URL(request.url).searchParams.get('article')
    const article = articles.get(stem)
    return article ? response({ stem, ...article }, 200) : response({ code: 'ARTICLE_NOT_FOUND' }, 404)
  }
}
