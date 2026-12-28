/**
 * GA4（Google アナリティクス）と Search Console から、週次レポート用の数字を取る
 *
 * 認証: サービスアカウントの JSON キー（GOOGLE_SERVICE_ACCOUNT_JSON）。閲覧権限だけを使う
 * 設定:
 *   GA4_PROPERTY_ID … GA4 のプロパティID（数字。G-XXXX の測定IDではない）
 *   GSC_SITE_URL    … Search Console のプロパティ（既定 https://sports-academia.com/。ドメインプロパティなら sc-domain:sports-academia.com）
 * どれかが未設定・失敗しても例外は投げず、その旨を返す（週次レポート自体は止めない）
 */
import * as crypto from 'crypto'

export type ServiceAccount = { client_email: string; private_key: string }

export type AnalyticsReport = {
  ga: null | {
    users: number
    usersPrev: number
    pageViews: number
    pageViewsPrev: number
    channels: { name: string; sessions: number }[]
    /**
     * よく読まれた記事。ボットの一瞬のアクセスで順位が動かないよう、読まれた時間（エンゲージメント時間）の順に並べる。
     * 「記事が見つかりません」（非公開・削除済みの記事）と、読まれた時間が0秒の記事は除く
     */
    topPages: { path: string; title: string; views: number; engagedSeconds: number }[]
    /** 記事内の「関連商品を探す」リンクのクリック数（GA4 の affiliate_click イベント） */
    affiliateClicks: number
  }
  gaError?: string
  gsc: null | {
    period: string
    clicks: number
    impressions: number
    ctr: number
    position: number
    topQueries: { query: string; clicks: number; impressions: number; position: number }[]
  }
  gscError?: string
}

const SCOPES = [
  'https://www.googleapis.com/auth/analytics.readonly',
  'https://www.googleapis.com/auth/webmasters.readonly',
].join(' ')

/** サービスアカウントの JWT を署名して、アクセストークンと交換する */
export async function getAccessToken(sa: ServiceAccount, scope: string = SCOPES): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email,
    scope,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url')
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
  })
  const json = (await res.json()) as { access_token?: string; error_description?: string; error?: string }
  if (!json.access_token) throw new Error(`認証に失敗: ${json.error_description ?? json.error ?? res.status}`)
  return json.access_token
}

export async function googlePost<T>(url: string, token: string, body: object): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = (await res.json()) as T & { error?: { message?: string } }
  if (!res.ok) throw new Error(`${res.status} ${json.error?.message ?? ''}`.trim())
  return json
}

// ─── GA4 ─────────────────────────────────────────────────────────────
type GaReport = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] }

type Options = { days: number; top: number }

async function fetchGa(token: string, propertyId: string, { days, top }: Options): Promise<NonNullable<AnalyticsReport['ga']>> {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`
  const thisWeek = { startDate: `${days}daysAgo`, endDate: 'yesterday' }
  const lastWeek = { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo` }
  const totals = (dateRange: object) =>
    googlePost<GaReport>(url, token, {
      dateRanges: [dateRange],
      metrics: [{ name: 'activeUsers' }, { name: 'screenPageViews' }],
    })
  const [cur, prev, channels, pages, affiliate] = await Promise.all([
    totals(thisWeek),
    totals(lastWeek),
    googlePost<GaReport>(url, token, {
      dateRanges: [thisWeek],
      dimensions: [{ name: 'sessionDefaultChannelGroup' }],
      metrics: [{ name: 'sessions' }],
      orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
      limit: 6,
    }),
    googlePost<GaReport>(url, token, {
      dateRanges: [thisWeek],
      dimensions: [{ name: 'pagePath' }, { name: 'pageTitle' }],
      metrics: [{ name: 'screenPageViews' }, { name: 'userEngagementDuration' }],
      dimensionFilter: { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/articles/' } } },
      orderBys: [{ metric: { metricName: 'userEngagementDuration' }, desc: true }],
      // 404 や 0 秒の行を除いたあとに top 本残るよう、多めに取る
      limit: top * 5,
    }),
    googlePost<GaReport>(url, token, {
      dateRanges: [thisWeek],
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }],
      dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { matchType: 'EXACT', value: 'affiliate_click' } } },
    }),
  ])
  const num = (r: GaReport, i: number) => Number(r.rows?.[0]?.metricValues[i]?.value ?? 0)
  return {
    users: num(cur, 0),
    pageViews: num(cur, 1),
    usersPrev: num(prev, 0),
    pageViewsPrev: num(prev, 1),
    channels: (channels.rows ?? []).map((r) => ({
      name: r.dimensionValues![0].value,
      sessions: Number(r.metricValues[0].value),
    })),
    affiliateClicks: num(affiliate, 0),
    topPages: toTopPages(pages, top),
  }
}

/** 非公開・削除済みの記事（404）のページタイトル */
const NOT_FOUND_TITLE = /^記事が見つかりません/

/**
 * GA4 の記事ページの行を「よく読まれた記事」にする。
 * ボットは滞在0秒で PV だけを増やすので、読まれた時間の順に並べ、0秒の記事と 404 のページを除く
 */
export function toTopPages(report: GaReport, top: number): NonNullable<AnalyticsReport['ga']>['topPages'] {
  return (report.rows ?? [])
    .map((r) => ({
      path: r.dimensionValues![0].value,
      title: r.dimensionValues![1].value.replace(/\s*\|\s*(?:NBA COURT VISION|SPORTS ACADEMIA)$/, ''),
      views: Number(r.metricValues[0].value),
      engagedSeconds: Math.round(Number(r.metricValues[1]?.value ?? 0)),
    }))
    .filter((p) => p.engagedSeconds > 0 && !NOT_FOUND_TITLE.test(p.title))
    .sort((a, b) => b.engagedSeconds - a.engagedSeconds || b.views - a.views)
    .slice(0, top)
}

// ─── Search Console ──────────────────────────────────────────────────
type GscResponse = { rows?: { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number }[] }

async function fetchGsc(token: string, siteUrl: string, { days, top }: Options): Promise<NonNullable<AnalyticsReport['gsc']>> {
  // Search Console のデータは2〜3日遅れて確定するため、3日前までの期間を見る
  const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10)
  const range = { startDate: day(days + 2), endDate: day(3) }
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`
  const [total, queries] = await Promise.all([
    googlePost<GscResponse>(url, token, { ...range }),
    googlePost<GscResponse>(url, token, { ...range, dimensions: ['query'], rowLimit: top * 2 }),
  ])
  const t = total.rows?.[0]
  return {
    period: `${range.startDate}〜${range.endDate}`,
    clicks: t?.clicks ?? 0,
    impressions: t?.impressions ?? 0,
    ctr: t?.ctr ?? 0,
    position: t?.position ?? 0,
    topQueries: (queries.rows ?? []).map((r) => ({
      query: r.keys![0],
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position,
    })),
  }
}

/**
 * 認証情報がなければ null を返す
 * @param days 集計する日数（既定7日。GA4 は前の同じ日数と比べる）
 * @param top  よく読まれた記事の件数（検索クエリはその2倍）
 */
export async function fetchAnalytics({ days = 7, top = 5 }: Partial<Options> = {}): Promise<AnalyticsReport | null> {
  const opts = { days, top }
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!raw) return null
  const report: AnalyticsReport = { ga: null, gsc: null }
  let token: string
  try {
    token = await getAccessToken(JSON.parse(raw) as ServiceAccount)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ...report, gaError: msg, gscError: msg }
  }

  const propertyId = process.env.GA4_PROPERTY_ID
  if (propertyId) {
    try {
      report.ga = await fetchGa(token, propertyId, opts)
    } catch (err) {
      report.gaError = err instanceof Error ? err.message : String(err)
    }
  } else {
    report.gaError = 'GA4_PROPERTY_ID が未設定'
  }

  try {
    report.gsc = await fetchGsc(token, process.env.GSC_SITE_URL || 'https://sports-academia.com/', opts)
  } catch (err) {
    report.gscError = err instanceof Error ? err.message : String(err)
  }
  return report
}

// ─── 記事ごとの数字（マーケ担当の学習・再告知用）─────────────────────
export type ArticleStats = {
  /** 記事のパス（/articles/<slug>）→ 期間中のページビュー */
  views: Map<string, number>
  /** 記事のパス → Bluesky 経由のセッション（utm_source=bluesky で入ってきた人） */
  blueskySessions: Map<string, number>
}

/** GA4 から、記事ごとのページビューと Bluesky 経由の流入を取る。認証情報がない・失敗したときは null */
export async function fetchArticleStats(days = 28): Promise<ArticleStats | null> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  const propertyId = process.env.GA4_PROPERTY_ID
  if (!raw || !propertyId) return null
  try {
    const token = await getAccessToken(JSON.parse(raw) as ServiceAccount)
    const url = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`
    const dateRanges = [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }]
    const [pages, social] = await Promise.all([
      googlePost<GaReport>(url, token, {
        dateRanges,
        dimensions: [{ name: 'pagePath' }],
        metrics: [{ name: 'screenPageViews' }],
        dimensionFilter: { filter: { fieldName: 'pagePath', stringFilter: { matchType: 'BEGINS_WITH', value: '/articles/' } } },
        limit: 500,
      }),
      googlePost<GaReport>(url, token, {
        dateRanges,
        dimensions: [{ name: 'landingPage' }],
        metrics: [{ name: 'sessions' }],
        dimensionFilter: { filter: { fieldName: 'sessionSource', stringFilter: { matchType: 'EXACT', value: 'bluesky' } } },
        limit: 500,
      }),
    ])
    const toMap = (r: GaReport) =>
      new Map(
        (r.rows ?? []).map((row) => [row.dimensionValues![0].value.split('?')[0], Number(row.metricValues[0].value)] as const),
      )
    return { views: toMap(pages), blueskySessions: toMap(social) }
  } catch (err) {
    console.warn(`⚠️  GA4（記事ごとの数字）: ${err instanceof Error ? err.message : err}`)
    return null
  }
}

// ─── 実際の読者の表示速度（app/components/WebVitals.tsx が送る cwv_* イベント） ─────────
export type WebVitalsSummary = { metric: 'LCP' | 'INP' | 'CLS'; n: number; good: number; ni: number; poor: number; avg: number }[]

/** GA4 から、読者の LCP・INP・CLS の評価の内訳と平均を取る。認証情報がない・失敗したときは null */
export async function fetchWebVitals(days = 28): Promise<WebVitalsSummary | null> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  const propertyId = process.env.GA4_PROPERTY_ID
  if (!raw || !propertyId) return null
  try {
    const token = await getAccessToken(JSON.parse(raw) as ServiceAccount)
    const r = await googlePost<GaReport>(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, token, {
      dateRanges: [{ startDate: `${days}daysAgo`, endDate: 'today' }],
      dimensions: [{ name: 'eventName' }],
      metrics: [{ name: 'eventCount' }, { name: 'eventValue' }],
      dimensionFilter: { filter: { fieldName: 'eventName', stringFilter: { matchType: 'BEGINS_WITH', value: 'cwv_' } } },
      limit: 50,
    })
    const out: WebVitalsSummary = (['LCP', 'INP', 'CLS'] as const).map((metric) => ({ metric, n: 0, good: 0, ni: 0, poor: 0, avg: 0 }))
    const sum = new Map<string, number>()
    for (const row of r.rows ?? []) {
      const [, m, rating] = row.dimensionValues![0].value.split('_')
      const o = out.find((x) => x.metric === m?.toUpperCase())
      if (!o || !(rating === 'good' || rating === 'ni' || rating === 'poor')) continue
      const n = Number(row.metricValues[0].value)
      o.n += n
      o[rating] += n
      sum.set(o.metric, (sum.get(o.metric) ?? 0) + Number(row.metricValues[1].value))
    }
    for (const o of out) o.avg = o.n ? (sum.get(o.metric) ?? 0) / o.n : 0
    return out
  } catch (err) {
    console.warn(`⚠️  GA4（表示速度）: ${err instanceof Error ? err.message : err}`)
    return null
  }
}

// ─── 検索の数字（記事 × 検索語）。SEO担当用 ─────────────────────────────
export type SearchRow = { page: string; query: string; clicks: number; impressions: number; ctr: number; position: number }

/**
 * Search Console から「ページ × 検索語」の数字を取る（データは2〜3日遅れて確定するため、3日前までの期間）
 * page はサイト内のパス（/articles/<slug>）にそろえる。認証情報がない・失敗したときは null
 */
export async function fetchSearchRows(days = 28): Promise<{ period: string; rows: SearchRow[] } | null> {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!raw) return null
  try {
    const token = await getAccessToken(JSON.parse(raw) as ServiceAccount)
    const siteUrl = process.env.GSC_SITE_URL || 'https://sports-academia.com/'
    const day = (offset: number) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10)
    const range = { startDate: day(days + 2), endDate: day(3) }
    const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`
    const res = await googlePost<GscResponse>(url, token, { ...range, dimensions: ['page', 'query'], rowLimit: 5000 })
    return {
      period: `${range.startDate}〜${range.endDate}`,
      rows: (res.rows ?? []).map((r) => ({
        page: new URL(r.keys![0]).pathname.replace(/\/$/, '') || '/',
        query: r.keys![1],
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.ctr,
        position: r.position,
      })),
    }
  } catch (err) {
    console.warn(`⚠️  Search Console（記事 × 検索語）: ${err instanceof Error ? err.message : err}`)
    return null
  }
}
