/**
 * 📣 マーケ担当: 公開した記事のX投稿文を作り、配信Issueを起票する
 *
 * publisher.ts から呼ばれる。単体でも実行できる:
 *   npx tsx scripts/newsroom/marketer.ts <slug>
 */
import * as path from 'path'
import { fileURLToPath } from 'url'
import { createClient } from '@supabase/supabase-js'
import { MODEL, logUsageSummary } from '../auto-generate'
import { ARTICLES_DIR, LABELS, SITE_URL, ArticleFile, callJson, createIssue, loadPersona, readArticle } from './_lib'
import { REPROMOTE_MARK, loadPostHistory, summarizeHistory } from './post-insights'

type Post = { type: string; text: string }

const POST_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['lead_reason', 'posts'],
  properties: {
    lead_reason: {
      type: 'string',
      description: '1番目に置いた投稿文（実際に投稿されるもの）を選んだ理由（1〜2文）。過去の反応のどの傾向を使ったか',
    },
    posts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'text'],
        properties: {
          type: { type: 'string', enum: ['データ訴求型', '議論喚起型', 'ストーリー型'] },
          text: { type: 'string', description: 'X投稿文（ハッシュタグ込み、URLなし、120字以内）' },
        },
      },
    },
  },
}

function toJST(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'medium', timeStyle: 'short' })
}

/** 過去の投稿の反応の要約（1回の実行で1度だけ集める） */
let historyCache: Promise<string> | null = null
function postHistory(): Promise<string> {
  historyCache ??= loadPostHistory()
    .then(summarizeHistory)
    .catch(() => '（反応のデータを取れなかった）')
  return historyCache
}

/**
 * 記事の配信案を作り、配信Issueを起票する
 * @param opts.repromote 公開から日がたった記事の再告知（「今読む理由」を添える）
 */
export async function promote(
  article: ArticleFile,
  publishedAt: string,
  opts: { repromote?: boolean; reason?: string } = {},
): Promise<number> {
  const { meta, body } = article
  const url = `${SITE_URL}/articles/${meta.slug}`
  const history = await postHistory()
  const task = opts.repromote
    ? `次の記事を再告知する。公開から日がたっているので、「いま読む理由」（${opts.reason ?? '時間がたっても価値がある内容'}）が伝わる投稿文を3パターン作ってほしい。初回の告知の焼き直しにしない。`
    : '次の記事の投稿文を3パターン作ってほしい。'
  const { posts, lead_reason } = await callJson<{ posts: Post[]; lead_reason: string }>({
    model: MODEL,
    system: loadPersona('marketer'),
    user: `${task}

## これまでの投稿の反応
${history}

## 記事
# ${meta.title}

${meta.excerpt}

${body}`,
    schema: POST_SCHEMA,
    effort: 'low',
    maxTokens: 8000,
  })

  const issueBody = [
    opts.repromote
      ? `> 📣 マーケ担当が作った**再告知**の配信案です。1番目の投稿文が自動投稿されます。`
      : `> 📣 マーケ担当が作った配信案です。1番目の投稿文が自動投稿されます。`,
    '',
    `**記事**: [${meta.title}](${url})`,
    opts.repromote ? `**再告知の理由**: ${opts.reason ?? ''}` : `**公開時刻**: ${toJST(publishedAt)}（この時刻以降に投稿）`,
    meta.issue ? `**企画**: #${meta.issue}` : '',
    `**1番目を選んだ理由**: ${lead_reason}`,
    '',
    ...posts.flatMap((p) => [`### ${p.type}（${p.text.length}字）`, '```text', `${p.text}\n${url}`, '```', '']),
    opts.repromote ? REPROMOTE_MARK : '',
  ].join('\n')

  const num = createIssue(`[${opts.repromote ? '再告知' : '配信'}] ${meta.title}`, issueBody, [LABELS.promo])
  console.log(`  📣 配信Issue #${num}`)
  return num
}

const isMain = process.argv[1] ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false
if (isMain) {
  // 使い方: npx tsx scripts/newsroom/marketer.ts <slug> [<slug> ...]
  // 公開済みの記事の配信案を作り直す（公開日時は Supabase から取る）
  const slugs = process.argv.slice(2)
  if (slugs.length === 0) {
    console.error('使い方: npx tsx scripts/newsroom/marketer.ts <slug> [<slug> ...]')
    process.exit(1)
  }
  ;(async () => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    const supabase = url && key ? createClient(url, key) : null
    let failed = 0
    for (const slug of slugs) {
      const article = readArticle(path.join(ARTICLES_DIR, `${slug}.md`))
      if (!article) {
        console.error(`❌ ${slug}: 記事ファイルがありません`)
        failed++
        continue
      }
      const { data } = supabase
        ? await supabase.from('articles').select('published_at').eq('slug', slug).maybeSingle()
        : { data: null }
      try {
        await promote(article, data?.published_at ?? new Date().toISOString())
      } catch (err) {
        console.error(`❌ ${slug}: ${err instanceof Error ? err.message : err}`)
        failed++
      }
    }
    logUsageSummary()
    if (failed > 0) process.exit(1)
  })()
}
