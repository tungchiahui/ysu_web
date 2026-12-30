import test from 'node:test'
import assert from 'node:assert/strict'
import { sharePreview } from '../utils/share-preview.ts'

const site = { logo: '/images/ysu-logo-800.jpg', description: '燕鹰战队介绍' }
const article = {
  title: '考核通知', type: 'article', description: '考核时间\n  周三 19:00', image: '/images/news/合影.jpg'
}

test('公开新闻使用文章摘要与站内配图，链接不带查询参数和锚点', () => {
  const preview = sharePreview('/news/test/?from=qq#time', article, site)
  assert.equal(preview.url, 'https://ysu.tungchiahui.cn/news/test')
  assert.equal(preview.image, 'https://ysu.tungchiahui.cn/images/news/%E5%90%88%E5%BD%B1.jpg')
  assert.equal(preview.description, '考核时间 周三 19:00')
  assert.equal(preview.card, 'summary_large_image')
})

test('无配图时使用队标，保留中文路径且不重复转义', () => {
  const profile = sharePreview('/team/%E8%91%A3', { title: '成员' }, site)
  assert.equal(profile.url, 'https://ysu.tungchiahui.cn/team/%E8%91%A3')
  assert.equal(profile.description, site.description)
  assert.equal(profile.image, 'https://ysu.tungchiahui.cn/images/ysu-logo-800.jpg')
  assert.equal(profile.card, 'summary')
  assert.equal(sharePreview('/', { title: '首页' }, site).url, 'https://ysu.tungchiahui.cn/')
})

test('口令文章即使已有解锁数据也不公开摘要和配图', () => {
  const preview = sharePreview('/wiki/lesson', { ...article, visibility: 'private' }, site)
  assert.match(preview.description, /口令/)
  assert.doesNotMatch(JSON.stringify(preview), /19:00|images\/news/)
  assert.equal(preview.image, 'https://ysu.tungchiahui.cn/images/ysu-logo-800.jpg')
})
