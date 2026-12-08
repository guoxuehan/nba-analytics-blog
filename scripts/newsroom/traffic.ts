/**
 * 📈 アクセスが急に増えた／減ったときの切り分け（GA4）
 * 直近 DAYS 日（今日を含む）の日別の数字と、急増日の「どこから・どこへ・本物か」を出す
 *   - 日別: ユーザー、PV、エンゲージメント率、平均エンゲージメント時間
 *   - 日別 × 参照元/メディア、国、端末、入口ページ（上位）
 * 平均エンゲージメント時間がほぼ 0 秒で、国や参照元が偏っていればボットの疑い
 * 使い方: DAYS=14 npx tsx scripts/newsroom/traffic.ts
 */
import { appendSummary } from './_lib'
import { getAccessToken, type ServiceAccount } from './analytics'

type GaReport = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] }

async function main() {
  const days = parseInt(process.env.DAYS || '14', 10)
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  const propertyId = process.env.GA4_PROPERTY_ID
  if (!raw || !propertyId) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON / GA4_PROPERTY_ID が未設定')
  const token = await getAccessToken(JSON.parse(raw) as ServiceAccount, 'https://www.googleapis.com/auth/analytics.readonly')
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`
  const range = { startDate: `${days - 1}daysAgo`, endDate: 'today' }
  const run = async (body: object) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateRanges: [range], ...body }), // body に dateRanges があればそちらが優先
    })
    const json = (await res.json()) as GaReport & { error?: { message?: string } }
    if (!res.ok) throw new Error(`${res.status} ${json.error?.message ?? ''}`)
    return json.rows ?? []
  }
  const dim = (r: NonNullable<GaReport['rows']>[number], i: number) => r.dimensionValues![i].value
  const met = (r: NonNullable<GaReport['rows']>[number], i: number) => Number(r.metricValues[i].value)

  const daily = await run({
    dimensions: [{ name: 'date' }],
    metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }, { name: 'engagementRate' }, { name: 'userEngagementDuration' }, { name: 'sessions' }],
    orderBys: [{ dimension: { dimensionName: 'date' } }],
  })
  const out: string[] = [`### 📈 日別（直近${days}日、今日を含む。今日は途中）`, '| 日付 | ユーザー | PV | セッション | エンゲージ率 | 平均エンゲージ秒/ユーザー |', '|---|---|---|---|---|---|']
  for (const r of daily) {
    const users = met(r, 0)
    out.push(`| ${dim(r, 0)} | ${users} | ${met(r, 1)} | ${met(r, 4)} | ${(met(r, 2) * 100).toFixed(0)}% | ${users ? (met(r, 3) / users).toFixed(1) : '-'} |`)
  }

  // 日別 × 切り口（各日の上位）
  const breakdown = async (name: string, label: string, top = 6) => {
    const rows = await run({
      dimensions: [{ name: 'date' }, { name }],
      metrics: [{ name: 'activeUsers' }, { name: 'userEngagementDuration' }],
      limit: 5000,
    })
    const byDate = new Map<string, { k: string; u: number; e: number }[]>()
    for (const r of rows) {
      const d = dim(r, 0)
      if (!byDate.has(d)) byDate.set(d, [])
      byDate.get(d)!.push({ k: dim(r, 1), u: met(r, 0), e: met(r, 1) })
    }
    out.push('', `### ${label}（日別の上位。ユーザー数 / 平均エンゲージ秒）`)
    for (const d of [...byDate.keys()].sort()) {
      const list = byDate.get(d)!.sort((a, b) => b.u - a.u).slice(0, top)
      out.push(`- ${d}: ${list.map((x) => `${x.k} ${x.u}（${x.u ? (x.e / x.u).toFixed(0) : 0}s）`).join(' / ')}`)
    }
  }
  await breakdown('sessionSourceMedium', '参照元 / メディア')
  await breakdown('country', '国')
  await breakdown('deviceCategory', '端末', 3)
  await breakdown('landingPagePlusQueryString', '入口ページ', 5)

  // PV がいちばん多い日の内訳（少数のセッションが大量に見たのか、多くの人が来たのか）
  const peak = [...daily].sort((a, b) => met(b, 1) - met(a, 1))[0]
  if (peak) {
    const d = dim(peak, 0)
    const day = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`
    const pv = async (dims: string[], label: string, top = 12) => {
      const rows = await run({
        dateRanges: [{ startDate: day, endDate: day }],
        dimensions: dims.map((name) => ({ name })),
        metrics: [{ name: 'screenPageViews' }, { name: 'activeUsers' }, { name: 'userEngagementDuration' }],
        orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }],
        limit: top,
      })
      out.push('', `### ${day} の PV の内訳: ${label}（PV / ユーザー / エンゲージ秒の合計）`)
      for (const r of rows) out.push(`- ${dims.map((_, i) => dim(r, i)).join(' / ')}: ${met(r, 0)} / ${met(r, 1)} / ${met(r, 2).toFixed(0)}`)
    }
    await pv(['country', 'city', 'browser', 'operatingSystem', 'sessionSourceMedium'], '誰が')
    await pv(['hour'], '時間帯（プロパティの時刻）', 24)
    await pv(['pagePath'], 'ページ', 20)
  }

  const text = out.join('\n')
  console.log(text)
  appendSummary(text)
}

main().catch((err) => {
  console.error('❌', err instanceof Error ? err.message : err)
  process.exit(1)
})
