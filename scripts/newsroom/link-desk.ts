/**
 * 🔗 リンク担当: 本文の自然な箇所に、関連する自社記事へのリンクを1〜2本入れる
 *
 * - 候補は、リポジトリにある記事（校閲を通った公開記事）。タグ・カテゴリ・タイトルの重なりで上位を絞ってから選ばせる
 * - リンクにするのは本文にすでにある語句だけ（文章は書き換えない）。見出し・図・既存のリンクの中には入れない
 * - 読者が次に読みたくなる記事だけ。無理に入れない（0本でもよい）
 *
 * 単体で使う: npx tsx scripts/newsroom/link-desk.ts <slug> [<slug> ...]   （--all で全記事）
 */
import * as fs from 'fs'
import * as path from 'path'
import { fileURLToPath } from 'url'
import { MODEL, logUsageSummary } from '../auto-generate'
import { ARTICLES_DIR, ArticleFile, callJson, readArticle, serializeArticle } from './_lib'

const MAX_LINKS = 2
const SHORTLIST = 12

type Candidate = { slug: string; title: string; excerpt: string; category: string; tags: string[] }

function loadCandidates(selfSlug: string): Candidate[] {
  if (!fs.existsSync(ARTICLES_DIR)) return []
  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith('.md') && f !== `${selfSlug}.md`)
    .map((f) => readArticle(path.join(ARTICLES_DIR, f)))
    .filter((a): a is ArticleFile => !!a)
    .map((a) => ({ slug: a.meta.slug, title: a.meta.title, excerpt: a.meta.excerpt, category: a.meta.category, tags: a.meta.tags }))
}

/** 共通のタグ（3点）・カテゴリ（1点）・タイトルの語（1点）で関連の強い順に並べる */
function shortlist(article: ArticleFile, all: Candidate[]): Candidate[] {
  const words = (s: string) => new Set(s.match(/[ァ-ヶー]{3,}|[一-龥]{2,}|[A-Za-z0-9]{3,}/g) ?? [])
  const mine = words(`${article.meta.title} ${article.meta.tags.join(' ')}`)
  const tags = new Set(article.meta.tags)
  return all
    .map((c) => ({
      c,
      score:
        c.tags.filter((t) => tags.has(t)).length * 3 +
        (c.category === article.meta.category ? 1 : 0) +
        [...words(`${c.title} ${c.tags.join(' ')}`)].filter((w) => mine.has(w)).length,
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, SHORTLIST)
    .map((x) => x.c)
}

/** 本文のうち、リンクを入れてよい部分（見出し・図・作品型の図・関連商品・既存のリンクを除いた段落） */
function linkableRanges(body: string): [number, number][] {
  const ranges: [number, number][] = []
  let pos = 0
  for (const block of body.split(/(\n{2,})/)) {
    const start = pos
    pos += block.length
    const t = block.trim()
    if (!t || t.startsWith('#') || t.startsWith('```') || t.startsWith(':::') || t.startsWith('|') || t.startsWith('>')) continue
    ranges.push([start, pos])
  }
  // ```chart ブロックは段落の分け方によらず除く
  const fenced = [...body.matchAll(/```[\s\S]*?```/g)].map((m) => [m.index!, m.index! + m[0].length])
  return ranges.filter(([a, b]) => !fenced.some(([fa, fb]) => a < fb && b > fa))
}

/** anchor を本文の段落の中で1か所だけリンクにする。入れられなければ null */
function insertLink(body: string, anchor: string, slug: string): string | null {
  if (!anchor || anchor.length < 4 || anchor.length > 24 || /[[\]()\n]/.test(anchor)) return null
  for (const [a, b] of linkableRanges(body)) {
    const para = body.slice(a, b)
    const i = para.indexOf(anchor)
    if (i < 0) continue
    // 既存のリンクの内側には入れない
    const before = para.slice(0, i)
    if ((before.match(/\[/g) ?? []).length > (before.match(/\]/g) ?? []).length) continue
    return body.slice(0, a + i) + `[${anchor}](/articles/${slug})` + body.slice(a + i + anchor.length)
  }
  return null
}

/**
 * 本文に関連記事へのリンクを入れる。入れたリンクの一覧と新しい本文を返す
 */
export async function addLinks(
  article: ArticleFile,
  opts: { only?: string[]; max?: number } = {},
): Promise<{ body: string; added: { anchor: string; slug: string; title: string }[] }> {
  const already = new Set([...article.body.matchAll(/\]\(\/articles\/([a-z0-9-]+)\)/g)].map((m) => m[1]))
  // only: リンク先をこの記事に限る（どこからもリンクされていない記事へ、関連する記事からリンクを入れるとき）
  const pool = loadCandidates(article.meta.slug)
  const candidates = (opts.only ? pool.filter((c) => opts.only!.includes(c.slug)) : shortlist(article, pool)).filter((c) => !already.has(c.slug))
  const room = (opts.max ?? MAX_LINKS) - already.size
  if (candidates.length === 0 || room <= 0) return { body: article.body, added: [] }

  const { links } = await callJson<{ links: { anchor: string; slug: string; reason: string }[] }>({
    model: MODEL,
    system:
      'あなたはスポーツ分析メディア「SPORTS ACADEMIA」（NBA の連載「COURT VISION」が中心。NFL は試験運用）の編集者だ。記事の本文に、読者が次に読みたくなる自社の関連記事へのリンクを入れる。' +
      'リンクにするのは本文にすでにある語句だけで、文章は一字も変えない。読者にとって自然で役に立つときだけ入れ、無理に入れない（0本でもよい）。',
    user: [
      `次の記事の本文に、候補の中から関連記事へのリンクを最大${room}本選んでほしい。`,
      '- anchor: リンクにする語句。本文の段落（見出し・図・表を除く）にそのまま含まれる4〜20字の短い語句（名詞句が望ましい）を、一字一句同じに写す。文全体をリンクにしない。',
      '- 語句は、リンク先の記事の内容を指すものにする（例: リンク先が「前半で決まる試合の割合」の記事なら「前半のうちに勝負が決まる」）。',
      '- 同じ記事への重複や、話の筋と関係の薄い記事は選ばない。',
      '',
      '## 候補の記事',
      ...candidates.map((c) => `- slug: ${c.slug}\n  ${c.title}\n  ${c.excerpt}`),
      '',
      `## 記事: ${article.meta.title}`,
      article.body,
    ].join('\n'),
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['links'],
      properties: {
        links: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['anchor', 'slug', 'reason'],
            properties: {
              anchor: { type: 'string' },
              slug: { type: 'string', enum: candidates.map((c) => c.slug) },
              reason: { type: 'string' },
            },
          },
        },
      },
    },
    effort: 'low',
    maxTokens: 4000,
  })

  let body = article.body
  const added: { anchor: string; slug: string; title: string }[] = []
  for (const l of links.slice(0, room)) {
    if (added.some((a) => a.slug === l.slug)) continue
    const next = insertLink(body, l.anchor.trim(), l.slug)
    if (!next) {
      console.warn(`  ⚠️  リンク担当: 「${l.anchor}」が本文の段落に見つからないため入れませんでした`)
      continue
    }
    body = next
    added.push({ anchor: l.anchor.trim(), slug: l.slug, title: candidates.find((c) => c.slug === l.slug)!.title })
  }
  return { body, added }
}

const isMain = process.argv[1] ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) : false
if (isMain) {
  ;(async () => {
    const args = process.argv.slice(2)
    const slugs = args.includes('--all')
      ? fs.readdirSync(ARTICLES_DIR).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, ''))
      : args
    if (slugs.length === 0) {
      console.error('使い方: npx tsx scripts/newsroom/link-desk.ts <slug> [...] | --all')
      process.exit(1)
    }
    for (const slug of slugs) {
      const file = path.join(ARTICLES_DIR, `${slug}.md`)
      const article = readArticle(file)
      if (!article) continue
      try {
        const { body, added } = await addLinks(article)
        if (added.length > 0) fs.writeFileSync(file, serializeArticle({ meta: article.meta, body }), 'utf-8')
        console.log(`🔗 ${slug}: ${added.map((a) => `「${a.anchor}」→ ${a.slug}`).join(' / ') || 'なし'}`)
      } catch (err) {
        console.error(`❌ ${slug}: ${err instanceof Error ? err.message : err}`)
      }
    }
    logUsageSummary()
  })()
}
