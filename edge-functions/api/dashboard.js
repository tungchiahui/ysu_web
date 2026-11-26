import { createDashboardService } from '../../utils/dashboard-service.mjs'

const handleDashboard = createDashboardService()

// EO 会先扫描入口源码中的 onRequest，再打包其依赖。
export function onRequest(context) {
  // Pages KV 可由项目命名空间绑定注入为运行时变量。
  const kv = typeof DASHBOARD_GITCODE_KV === 'undefined' ? context.env?.DASHBOARD_GITCODE_KV : DASHBOARD_GITCODE_KV
  return handleDashboard(context, kv)
}
