/**
 * 📥 取り込み: 管理画面や旧パイプラインで公開し、リポジトリにない記事を content/articles/ に取り込む
 *
 * 使い方: SINCE=2026-11-01 npx tsx scripts/newsroom/import-articles.ts
 * - 公開日時が SINCE 以降で、content/articles/<slug>.md がない記事が対象
 * - 企画や取材データの記録がないため、公開中の本文を「取材データ」として取材メモ（content/notes/<slug>.md）に残す。
 *   改稿（rewrite.ts）はこの取材メモだけを根拠にするので、本文にない数字は足されない
 */
import * as fs from 'fs'
import * as path from 'path'
import { createClient } from '@supabase/supabase-js'
import { VALID_CATEGORIES } from '../auto-publish'
import { ARTICLES_DIR, NOTES_DIR, appendSummary, serializeArticle } from './_lib'

type Row = { slug: string; title: string; excerpt: string | null; content: string; tags: string[] | null; category: string; published_at: string }

async function main() {
  const since = process.env.SINCE || '2026-11-01'
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
  const { data, error } = await supabase
    .from('articles')
    .select('slug, title, excerpt, content, tags, category, published_at')
    .eq('published', true)
    .gte('published_at', `${since}T00:00:00+09:00`)
    .order('published_at', { ascending: true })
  if (error) throw new Error(`記事の取得に失敗: ${error.message}`)

  fs.mkdirSync(ARTICLES_DIR, { recursive: true })
  fs.mkdirSync(NOTES_DIR, { recursive: true })
  const imported: string[] = []
  for (const r of (data ?? []) as Row[]) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.slug)) {
      console.warn(`⚠️  ${r.slug}: slug の形式が違うため取り込みません`)
      continue
    }
    const file = path.join(ARTICLES_DIR, `${r.slug}.md`)
    if (fs.existsSync(file)) continue
    const category = VALID_CATEGORIES.includes(r.category) ? r.category : 'player_analysis'
    fs.writeFileSync(
      file,
      serializeArticle({
        meta: { title: r.title, slug: r.slug, category, tags: r.tags ?? [], excerpt: r.excerpt ?? '' },
        body: r.content,
      }),
      'utf-8',
    )
    fs.writeFileSync(
      path.join(NOTES_DIR, `${r.slug}.md`),
      [
        `# 取材メモ: ${r.title}`,
        '',
        `> 📥 ${r.published_at.slice(0, 10)} に公開した記事を取り込んだもの。企画や取材データの記録がないため、公開中の本文を取材データとする。`,
        '> 改稿では、この本文にある数字・事実だけを使う（本文にない数字は足さない）。',
        '',
        '## 取材データ（公開中の本文）',
        '```text',
        r.content.replace(/```/g, "'''"),
        '```',
        '',
      ].join('\n'),
      'utf-8',
    )
    imported.push(`${r.published_at.slice(0, 10)} ${r.slug}`)
    console.log(`📥 ${r.published_at.slice(0, 10)} ${r.slug}`)
  }
  appendSummary(`### 📥 取り込み（${since} 以降）\n${imported.map((s) => `- ${s}`).join('\n') || '- なし'}`)
}

main().catch((err) => {
  console.error('❌ 取り込み:', err instanceof Error ? err.message : err)
  process.exit(1)
})
