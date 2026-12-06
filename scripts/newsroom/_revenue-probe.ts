/** （一時）収益の提案用に、GA4・Search Console の数字を出す。読み取りだけ */
import { ServiceAccount, getAccessToken, googlePost } from './analytics'
type R = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] }
export async function probe() {
  const sa = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON!) as ServiceAccount
  const token = await getAccessToken(sa)
  const ga = `https://analyticsdata.googleapis.com/v1beta/properties/${process.env.GA4_PROPERTY_ID}:runReport`
  const show = (title: string, r: R) => {
    console.log(`## ${title}`)
    for (const row of r.rows ?? []) console.log(`  ${(row.dimensionValues ?? []).map((d) => d.value).join(' | ')} :: ${row.metricValues.map((m) => m.value).join(' / ')}`)
  }
  const q = (body: object) => googlePost<R>(ga, token, body)
  show('週ごと（ユーザー/PV/セッション/平均エンゲージ秒）', await q({ dateRanges: [{ startDate: '2026-09-01', endDate: 'today' }], dimensions: [{ name: 'yearWeek' }], metrics: [{ name: 'totalUsers' }, { name: 'screenPageViews' }, { name: 'sessions' }, { name: 'userEngagementDuration' }], orderBys: [{ dimension: { dimensionName: 'yearWeek' } }] }))
  show('流入元（28日、セッション/PV）', await q({ dateRanges: [{ startDate: '28daysAgo', endDate: 'today' }], dimensions: [{ name: 'sessionDefaultChannelGroup' }], metrics: [{ name: 'sessions' }, { name: 'screenPageViews' }] }))
  show('参照元（28日）', await q({ dateRanges: [{ startDate: '28daysAgo', endDate: 'today' }], dimensions: [{ name: 'sessionSource' }], metrics: [{ name: 'sessions' }], limit: 15 }))
  show('端末（28日）', await q({ dateRanges: [{ startDate: '28daysAgo', endDate: 'today' }], dimensions: [{ name: 'deviceCategory' }], metrics: [{ name: 'sessions' }] }))
  show('イベント（28日）', await q({ dateRanges: [{ startDate: '28daysAgo', endDate: 'today' }], dimensions: [{ name: 'eventName' }], metrics: [{ name: 'eventCount' }], limit: 40 }))
  show('ページ（28日 PV 上位）', await q({ dateRanges: [{ startDate: '28daysAgo', endDate: 'today' }], dimensions: [{ name: 'pagePath' }], metrics: [{ name: 'screenPageViews' }, { name: 'userEngagementDuration' }], orderBys: [{ metric: { metricName: 'screenPageViews' }, desc: true }], limit: 20 }))
  const site = process.env.GSC_SITE_URL || 'sc-domain:sports-academia.com'
  const gsc = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`
  const g = await googlePost<{ rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }>(gsc, token, { startDate: '2026-09-01', endDate: new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10), dimensions: ['date'], rowLimit: 200 })
  const wk = new Map<string, { c: number; i: number }>()
  for (const r of g.rows ?? []) { const d = new Date(r.keys[0]); const k = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10); const o = wk.get(k) ?? { c: 0, i: 0 }; o.c += r.clicks; o.i += r.impressions; wk.set(k, o) }
  console.log('## Search Console 週ごと（クリック/表示）'); for (const [k, o] of [...wk].sort()) console.log(`  ${k} :: ${o.c} / ${o.i}`)
  const gq = await googlePost<{ rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }>(gsc, token, { startDate: new Date(Date.now() - 31 * 864e5).toISOString().slice(0, 10), endDate: new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10), dimensions: ['query'], rowLimit: 25 })
  console.log('## 検索語（28日 表示上位）'); for (const r of (gq.rows ?? []).sort((a, b) => b.impressions - a.impressions)) console.log(`  ${r.keys[0]} :: ${r.clicks} / ${r.impressions} / ${r.position.toFixed(1)}`)
}
