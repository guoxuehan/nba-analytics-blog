/**
 * 🔗 孤立した記事へのリンク: どの記事からもリンクされていない公開記事に、関連の強い公開記事の本文からリンクを1本入れる
 *
 * - SEOプロダクト担当の点検（Issue #206 の提案2）で、97本中34本が孤立していたため
 * - リンク元は、共通のタグ（3点）と同じカテゴリ（1点）で関連の強い順に最大3本試す。本文のリンクが3本以上ある記事は使わない
 * - リンクにするのは、リンク元の本文にすでにある語句だけ（文章は変えない）。合う語句がなければ入れない
 * - 公開中の記事だけ（Supabase の published）。非公開の記事へのリンクは、読者には404になるため
 * 使い方: npx tsx scripts/newsroom/link-orphans.ts   （DRY_RUN=1 なら書き込まない）
 */
import * as fs from 'fs'
import * as path from 'path'
import { createClient } from '@supabase/supabase-js'
import { logUsageSummary } from '../auto-generate'
import { ARTICLES_DIR, ArticleFile, appendSummary, readArticle, serializeArticle } from './_lib'
import { addLinks } from './link-desk'

const MAX_BODY_LINKS = 3
const LINK = /\]\(\/articles\/([a-z0-9-]+)\)/g

async function publishedSlugs(): Promise<Set<string> | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return null
  const { data, error } = await createClient(url, key).from('articles').select('slug').eq('published', true).limit(2000)
  if (error) throw new Error(`公開記事の取得に失敗: ${error.message}`)
  return new Set((data ?? []).map((r: { slug: string }) => r.slug))
}

async function main() {
  const files = fs.readdirSync(ARTICLES_DIR).filter((f) => f.endsWith('.md'))
  let articles = files.map((f) => readArticle(path.join(ARTICLES_DIR, f))).filter((a): a is ArticleFile => !!a)
  const published = await publishedSlugs()
  if (published) articles = articles.filter((a) => published.has(a.meta.slug))
  else console.warn('⚠️  Supabase に接続できないため、リポジトリの全記事を公開中とみなします')

  const linksOf = (a: ArticleFile) => [...a.body.matchAll(LINK)].map((m) => m[1]).filter((s) => s !== a.meta.slug)
  const inbound = new Map(articles.map((a) => [a.meta.slug, 0]))
  for (const a of articles) for (const s of linksOf(a)) if (inbound.has(s)) inbound.set(s, inbound.get(s)! + 1)
  const orphans = articles.filter((a) => inbound.get(a.meta.slug) === 0)
  console.log(`🔗 公開記事 ${articles.length} 本のうち、どこからもリンクされていない記事 ${orphans.length} 本`)

  const bySlug = new Map(articles.map((a) => [a.meta.slug, a]))
  const done: string[] = []
  const skipped: string[] = []
  for (const o of orphans) {
    const tags = new Set(o.meta.tags)
    const sources = articles
      .filter((a) => a.meta.slug !== o.meta.slug && linksOf(bySlug.get(a.meta.slug)!).length < MAX_BODY_LINKS)
      .map((a) => ({ a, score: a.meta.tags.filter((t) => tags.has(t)).length * 3 + (a.meta.category === o.meta.category ? 1 : 0) }))
      .filter((x) => x.score >= 3) // 共通のタグが1つ以上ある記事だけ
      .sort((x, y) => y.score - x.score)
      .slice(0, 3)
    let linked = false
    for (const { a } of sources) {
      const current = bySlug.get(a.meta.slug)!
      try {
        const { body, added } = await addLinks(current, { only: [o.meta.slug], max: MAX_BODY_LINKS })
        if (added.length === 0) continue
        const next = { meta: current.meta, body }
        bySlug.set(a.meta.slug, next)
        if (process.env.DRY_RUN !== '1') fs.writeFileSync(path.join(ARTICLES_DIR, `${a.meta.slug}.md`), serializeArticle(next), 'utf-8')
        console.log(`  ✅ ${o.meta.slug} ← ${a.meta.slug}（「${added[0].anchor}」）`)
        done.push(`${o.meta.title} ← ${current.meta.title}（「${added[0].anchor}」）`)
        linked = true
        break
      } catch (err) {
        console.warn(`  ⚠️  ${a.meta.slug}: ${err instanceof Error ? err.message : err}`)
      }
    }
    if (!linked) {
      console.log(`  －  ${o.meta.slug}: 合う語句のある関連記事が見つからず（候補 ${sources.length} 本）`)
      skipped.push(o.meta.title)
    }
  }
  console.log(`🔗 リンクを入れた ${done.length} 本 / 見送り ${skipped.length} 本`)
  appendSummary([`### 🔗 孤立した記事へのリンク`, `- 入れた ${done.length} 本 / 見送り ${skipped.length} 本`, ...done.map((d) => `  - ${d}`)].join('\n'))
  logUsageSummary()
}

main().catch((err) => {
  console.error('❌ 孤立した記事へのリンク:', err instanceof Error ? err.message : err)
  process.exit(1)
})
