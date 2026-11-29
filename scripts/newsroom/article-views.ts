/**
 * 📊 記事ごとの PV（GA4）を一覧にする。記事の点検や改稿の優先度を決めるため
 * 使い方: DAYS=90 npx tsx scripts/newsroom/article-views.ts
 */
import { appendSummary } from './_lib'
import { fetchArticleStats } from './analytics'

async function main() {
  const days = parseInt(process.env.DAYS || '90', 10)
  const stats = await fetchArticleStats(days)
  if (!stats) throw new Error('GA4 の認証情報がないか、取得に失敗しました')
  const rows = [...stats.views.entries()].sort((a, b) => b[1] - a[1])
  const total = rows.reduce((a, [, v]) => a + v, 0)
  console.log(`VIEWS_JSON ${JSON.stringify(Object.fromEntries(rows))}`)
  appendSummary(
    [`### 📊 記事ごとの PV（直近${days}日、合計 ${total}）`, '| PV | 記事 |', '|---|---|', ...rows.map(([p, v]) => `| ${v} | ${p} |`)].join('\n'),
  )
}

main().catch((err) => {
  console.error('❌', err instanceof Error ? err.message : err)
  process.exit(1)
})
