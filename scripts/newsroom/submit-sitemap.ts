/**
 * 🗺 Search Console にサイトマップを送信する（記事をまとめて非公開にした・書き直したあとに使う）
 *
 * 認証: GOOGLE_SERVICE_ACCOUNT_JSON（書き込み権限 webmasters を使う）
 * サービスアカウントが Search Console のプロパティで「オーナー」または「フル」権限を持っている必要がある
 */
import { appendSummary } from './_lib'
import { ServiceAccount, getAccessToken } from './analytics'

const SITE = process.env.NEXT_PUBLIC_SITE_URL || 'https://sports-academia.com'
const PROPERTY = process.env.GSC_SITE_URL || 'https://sports-academia.com/'
const SITEMAPS = [`${SITE}/sitemap.xml`, `${SITE}/news-sitemap.xml`]

async function main() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON
  if (!raw) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON が未設定です')
  const sa = JSON.parse(raw) as ServiceAccount
  const token = await getAccessToken(sa, 'https://www.googleapis.com/auth/webmasters')
  const base = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(PROPERTY)}/sitemaps`
  const lines: string[] = ['### 🗺 サイトマップの送信', `- プロパティ: ${PROPERTY}`, `- サービスアカウント: ${sa.client_email}`]
  let failed = 0
  for (const url of SITEMAPS) {
    const res = await fetch(`${base}/${encodeURIComponent(url)}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` } })
    if (res.ok) {
      lines.push(`- ✅ 送信: ${url}`)
    } else {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
      lines.push(`- ❌ ${url}: ${res.status} ${body.error?.message ?? ''}`)
      failed++
    }
  }
  // 送信後の状態（最後に送信・読み込まれた日時、エラー・警告の数）
  const list = await fetch(base, { headers: { Authorization: `Bearer ${token}` } })
  if (list.ok) {
    const json = (await list.json()) as {
      sitemap?: { path: string; lastSubmitted?: string; lastDownloaded?: string; errors?: string; warnings?: string; contents?: { submitted?: string }[] }[]
    }
    for (const s of json.sitemap ?? []) {
      lines.push(
        `- ${s.path}: 送信 ${s.lastSubmitted ?? '—'} / 読み込み ${s.lastDownloaded ?? '—'} / URL ${s.contents?.[0]?.submitted ?? '—'} / エラー ${s.errors ?? 0} / 警告 ${s.warnings ?? 0}`,
      )
    }
  }
  const text = lines.join('\n')
  console.log(text)
  appendSummary(text)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error('❌ サイトマップの送信:', err instanceof Error ? err.message : err)
  process.exit(1)
})
