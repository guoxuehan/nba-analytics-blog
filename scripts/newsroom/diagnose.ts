/**
 * 🩺 伸び悩みの切り分け用の生データ（読み取りのみ）
 * Search Console と GA4 の数字を、分析しやすい形で実行ログに JSON で出す（DIAG_JSON <名前> <JSON>）
 *   - Search Console: 日別、ページ別、ページ × 検索語（直近 DAYS 日）
 *   - GA4: 流入チャネル別のセッション・関与セッション、入口ページ × チャネル、新規/再訪、日別 × チャネル
 * 使い方: DAYS=90 npx tsx scripts/newsroom/diagnose.ts
 */
import { getAccessToken, type ServiceAccount } from './analytics'

type GaRow = { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }
type GscRow = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }

const out = (name: string, data: unknown) => console.log(`DIAG_JSON ${name} ${JSON.stringify(data)}`)

async function post<T>(url: string, token: string, body: object): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = (await res.json()) as T & { error?: { message?: string } }
  if (!res.ok) throw new Error(`${res.status} ${json.error?.message ?? ''}`)
  return json
}

async function main() {
  const days = parseInt(process.env.DAYS || '90', 10)
  // 順位表の項目（チームページで使える項目の確認用）
  try {
    const espn = (await (await fetch('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings')).json()) as {
      children?: { name: string; standings: { entries: { team: { abbreviation: string }; stats: object[] }[] } }[]
    }
    const e = espn.children?.[0]?.standings.entries[0]
    out('espn_entry', { team: e?.team.abbreviation, stats: e?.stats })
  } catch (err) {
    console.warn('ESPN', err)
  }
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON が未設定')
  const token = await getAccessToken(JSON.parse(raw) as ServiceAccount)

  // ── Search Console ──
  const siteUrl = process.env.GSC_SITE_URL || 'https://sports-academia.com/'
  const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10)
  const range = { startDate: day(days + 2), endDate: day(3) }
  const gscUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`
  const gsc = async (dimensions: string[]) => {
    const rows: GscRow[] = []
    for (let startRow = 0; ; startRow += 25000) {
      const res = await post<{ rows?: GscRow[] }>(gscUrl, token, { ...range, dimensions, rowLimit: 25000, startRow })
      rows.push(...(res.rows ?? []))
      if ((res.rows ?? []).length < 25000) break
    }
    return rows.map((r) => [...(r.keys ?? []), r.clicks, r.impressions, Number(r.position.toFixed(1))])
  }
  out('gsc_range', range)
  out('gsc_date', await gsc(['date']))
  out('gsc_page', await gsc(['page']))
  out('gsc_page_query', await gsc(['page', 'query']))
  out('gsc_country', await gsc(['country']))

  // ── GA4 ──
  const propertyId = process.env.GA4_PROPERTY_ID
  if (!propertyId) throw new Error('GA4_PROPERTY_ID が未設定')
  const gaUrl = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`
  const ga = async (dims: string[], metrics: string[]) => {
    const res = await post<{ rows?: GaRow[] }>(gaUrl, token, {
      dateRanges: [{ startDate: `${days - 1}daysAgo`, endDate: 'today' }],
      dimensions: dims.map((name) => ({ name })),
      metrics: metrics.map((name) => ({ name })),
      limit: 100000,
    })
    return (res.rows ?? []).map((r) => [...(r.dimensionValues ?? []).map((d) => d.value), ...r.metricValues.map((m) => Number(m.value))])
  }
  const m = ['sessions', 'engagedSessions', 'activeUsers', 'screenPageViews', 'userEngagementDuration']
  out('ga_channel', await ga(['sessionDefaultChannelGroup'], m))
  out('ga_source', await ga(['sessionSourceMedium', 'country'], m))
  out('ga_landing_channel', await ga(['landingPage', 'sessionDefaultChannelGroup'], m))
  out('ga_new_returning', await ga(['newVsReturning', 'sessionDefaultChannelGroup'], m))
  out('ga_date_channel', await ga(['date', 'sessionDefaultChannelGroup'], m))
  out('ga_page', await ga(['pagePath'], ['screenPageViews', 'activeUsers', 'userEngagementDuration']))
}

main().catch((err) => {
  console.error('❌', err instanceof Error ? err.message : err)
  process.exit(1)
})
