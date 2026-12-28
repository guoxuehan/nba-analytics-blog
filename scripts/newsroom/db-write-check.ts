/**
 * 🔐 Supabase の書き込みの点検（手動実行: db-write-check.yml）
 *   1. Edge Function「db-write」が GitHub の OIDC で認証できるか
 *   2. 関数経由で記事を書き換えられるか（最新の記事の updated_at を同じ値で上書きするだけ。中身は変わらない）
 *   3. 公開キー（anon）では記事を書き換えられず、お問い合わせも読めないか
 *   4. 本番サイト（Vercel の管理画面の経路）から Edge Function の認証が通るか（/api/health/db-write）
 *   5. 下書き・非公開の記事: 公開キーでは読めず、関数経由（管理画面・公開処理と同じ読み方）では読めるか
 *   6. タグの一覧（/tags/<key>）が開き、旧URL（/tag/<日本語>）が転送されるか
 */
import { tagPath } from '../../lib/tag-url'
import { createClient } from '@supabase/supabase-js'
import { createWriteClient } from '../../lib/supabase-write'

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, '')
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  const results: string[] = []
  let failed = 0
  const check = (ok: boolean, label: string) => {
    results.push(`${ok ? '✅' : '❌'} ${label}`)
    if (!ok) failed++
  }

  // 1. 認証
  const tokenRes = await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=sports-academia-db-write`, {
    headers: { Authorization: `bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  })
  const { value } = (await tokenRes.json()) as { value: string }
  const who = await fetch(`${url}/functions/v1/db-write/whoami`, { headers: { 'x-github-oidc': value, apikey: anonKey } })
  check(who.ok, `Edge Function の認証（GitHub OIDC）: ${who.status} ${await who.text()}`)
  const noAuth = await fetch(`${url}/functions/v1/db-write/whoami`, { headers: { apikey: anonKey } })
  check(noAuth.status === 401, `認証なしは断られる: ${noAuth.status}`)

  // 2. 関数経由の書き込み（同じ値で上書き）
  const write = createWriteClient()
  const { data: latest, error: readErr } = await write
    .from('articles')
    .select('slug, updated_at')
    .order('published_at', { ascending: false })
    .limit(1)
    .single()
  check(!readErr && !!latest, `関数経由の読み取り: ${readErr?.message ?? latest?.slug}`)
  if (latest) {
    const { data, error } = await write.from('articles').update({ updated_at: latest.updated_at }).eq('slug', latest.slug).select('slug')
    check(!error && data?.length === 1, `関数経由の書き込み（${latest.slug} の updated_at を同じ値で上書き）: ${error?.message ?? `${data?.length}行`}`)

    // 3. 公開キーでは書き換えられない
    const anon = createClient(url, anonKey)
    const { data: anonData, error: anonErr } = await anon
      .from('articles')
      .update({ updated_at: latest.updated_at })
      .eq('slug', latest.slug)
      .select('slug')
    const blocked = !!anonErr || (anonData?.length ?? 0) === 0
    results.push(`${blocked ? '🔒' : '⚠️'} 公開キーでの記事の書き換え: ${blocked ? 'できない' : 'できてしまう'}`)
    const { data: contacts } = await anon.from('contacts').select('id').limit(1)
    results.push(`${(contacts?.length ?? 0) === 0 ? '🔒' : '⚠️'} 公開キーでのお問い合わせの閲覧: ${(contacts?.length ?? 0) === 0 ? 'できない' : 'できてしまう'}`)
    const { count } = await write.from('contacts').select('id', { count: 'exact', head: true })
    check(typeof count === 'number', `関数経由のお問い合わせの件数（管理画面と同じ読み方）: ${count}`)
  }

  // 4. Vercel（管理画面の経路）
  const site = (process.env.NEXT_PUBLIC_SITE_URL || 'https://sports-academia.com').replace(/\/$/, '')
  const health = await fetch(`${site}/api/health/db-write?t=${Date.now()}`)
  check(health.ok, `本番サイトからの認証（Vercel OIDC）: ${health.status} ${await health.text()}`)

  // 5. 下書き・非公開の記事
  const anonClient = createClient(url, anonKey)
  const { count: anonDrafts } = await anonClient.from('articles').select('id', { count: 'exact', head: true }).eq('published', false)
  results.push(`${(anonDrafts ?? 0) === 0 ? '🔒' : '⚠️'} 公開キーで読める下書き・非公開の記事: ${anonDrafts ?? 0}本`)
  const { count: proxyDrafts, error: draftErr } = await write.from('articles').select('id', { count: 'exact', head: true }).eq('published', false)
  check(!draftErr && typeof proxyDrafts === 'number', `関数経由で読める下書き・非公開の記事（管理画面と同じ読み方）: ${draftErr?.message ?? `${proxyDrafts}本`}`)

  // 6. タグの一覧
  const { data: tagged } = await anonClient.from('articles').select('tags').eq('published', true).not('tags', 'is', null).limit(20)
  const tag = (tagged ?? []).flatMap((r: { tags: string[] | null }) => r.tags ?? []).find((t) => /[^\x00-\x7f]/.test(t))
  if (tag) {
    const page = await fetch(`${site}${tagPath(tag)}`)
    check(page.ok, `タグの一覧（#${tag} → ${tagPath(tag)}）: ${page.status}`)
    const old = await fetch(`${site}/tag/${encodeURIComponent(tag)}`, { redirect: 'manual' })
    check([301, 308].includes(old.status) && (old.headers.get('location') ?? '').endsWith(tagPath(tag)), `旧URL（/tag/${tag}）の転送: ${old.status} → ${old.headers.get('location')}`)
  }

  console.log(results.join('\n'))
  if (process.env.GITHUB_STEP_SUMMARY) {
    const fs = await import('fs')
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, ['### 🔐 Supabase の書き込みの点検', ...results.map((r) => `- ${r}`)].join('\n') + '\n')
  }
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error('❌', err instanceof Error ? err.message : err)
  process.exit(1)
})
