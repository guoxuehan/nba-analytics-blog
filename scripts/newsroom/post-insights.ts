/**
 * 📣 マーケ担当の学習: これまでに投稿した配信案と、その反応を集める
 *
 * - 投稿済みの配信Issue（マーケ:配信済）から、投稿文・型（データ訴求型など）・記事・投稿URLを読む
 * - Bluesky の公開API（認証不要）で、いいね・リポスト・返信・引用の数を取る
 * - GA4 で、記事ごとの Bluesky 経由の流入（utm_source=bluesky）を取る（未設定なら省く）
 * どれかが失敗しても例外は投げず、取れた分だけで要約する（配信案づくりは止めない）
 */
import { LABELS, ghJson } from './_lib'
import { fetchArticleStats } from './analytics'

const BSKY_PUBLIC = 'https://public.api.bsky.app/xrpc'

/** 再告知の配信Issueに付ける印 */
export const REPROMOTE_MARK = '<!-- newsroom:repromote -->'

export type PostRecord = {
  issue: number
  postedAt: string
  slug: string
  type: string
  text: string
  repromote: boolean
  blueskyUrl?: string
  likes?: number
  reposts?: number
  replies?: number
  quotes?: number
  /** 記事への Bluesky 経由の流入（記事単位。同じ記事の投稿が複数あれば合算になる） */
  articleSessions?: number
}

type IssueRow = {
  number: number
  body: string
  closedAt: string | null
  comments: { body: string }[]
}

function parseIssue(i: IssueRow): PostRecord | null {
  const slug = i.body.match(/\/articles\/([a-z0-9-]+)/)?.[1]
  const text = i.body.match(/```text\r?\n([\s\S]*?)\r?\n```/)?.[1]?.replace(/\s*https?:\/\/\S+\s*$/, '').trim()
  const type = i.body.match(/^###\s*(\S+?型)/m)?.[1] ?? '不明'
  if (!slug || !text) return null
  const blueskyUrl = i.comments.map((c) => c.body.match(/https:\/\/bsky\.app\/profile\/[^\s)]+\/post\/[a-z0-9]+/)?.[0]).find(Boolean)
  return {
    issue: i.number,
    postedAt: i.closedAt ?? '',
    slug,
    type,
    text,
    repromote: i.body.includes(REPROMOTE_MARK),
    blueskyUrl,
  }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return (await res.json()) as T
}

/** bsky.app の投稿URL → at:// URI（ハンドルは DID に解決する） */
async function toAtUris(urls: string[]): Promise<Map<string, string>> {
  const dids = new Map<string, string>()
  const out = new Map<string, string>()
  for (const url of urls) {
    const [, actor, rkey] = url.match(/profile\/([^/]+)\/post\/([a-z0-9]+)/) ?? []
    if (!actor || !rkey) continue
    let did = actor.startsWith('did:') ? actor : dids.get(actor)
    if (!did) {
      did = (await getJson<{ did: string }>(`${BSKY_PUBLIC}/com.atproto.identity.resolveHandle?handle=${actor}`)).did
      dids.set(actor, did)
    }
    out.set(url, `at://${did}/app.bsky.feed.post/${rkey}`)
  }
  return out
}

/** 直近の投稿と、その反応 */
export async function loadPostHistory(limit = 30): Promise<PostRecord[]> {
  let rows: IssueRow[]
  try {
    rows = ghJson<IssueRow[]>([
      'issue', 'list', '--state', 'closed', '--label', LABELS.posted,
      '--json', 'number,body,closedAt,comments', '--limit', String(limit),
    ])
  } catch (err) {
    console.warn(`⚠️  投稿の履歴を読めませんでした: ${err instanceof Error ? err.message : err}`)
    return []
  }
  const posts = rows.map(parseIssue).filter((p): p is PostRecord => !!p)

  // Bluesky の反応
  try {
    const uris = await toAtUris(posts.map((p) => p.blueskyUrl).filter((u): u is string => !!u))
    const all = [...uris.values()]
    type Counts = { uri: string; likeCount?: number; repostCount?: number; replyCount?: number; quoteCount?: number }
    const stats = new Map<string, Counts>()
    for (let i = 0; i < all.length; i += 25) {
      const q = all.slice(i, i + 25).map((u) => `uris=${encodeURIComponent(u)}`).join('&')
      const { posts: found } = await getJson<{ posts: Counts[] }>(
        `${BSKY_PUBLIC}/app.bsky.feed.getPosts?${q}`,
      )
      for (const p of found) stats.set(p.uri, p)
    }
    for (const p of posts) {
      const s = p.blueskyUrl ? stats.get(uris.get(p.blueskyUrl) ?? '') : undefined
      if (!s) continue
      p.likes = s.likeCount ?? 0
      p.reposts = s.repostCount ?? 0
      p.replies = s.replyCount ?? 0
      p.quotes = s.quoteCount ?? 0
    }
  } catch (err) {
    console.warn(`⚠️  Bluesky の反応を取れませんでした: ${err instanceof Error ? err.message : err}`)
  }

  // 記事への流入（GA4）
  const ga = await fetchArticleStats(28)
  if (ga) for (const p of posts) p.articleSessions = ga.blueskySessions.get(`/articles/${p.slug}`) ?? 0
  return posts
}

const engagement = (p: PostRecord) => (p.likes ?? 0) + (p.reposts ?? 0) * 2 + (p.replies ?? 0) * 2 + (p.quotes ?? 0) * 2

/** マーケ担当に渡す「過去の反応」の要約（Markdown） */
export function summarizeHistory(posts: PostRecord[]): string {
  const measured = posts.filter((p) => p.likes !== undefined)
  if (measured.length === 0) return '（まだ反応のデータがない。型ごとの傾向は判断できないので、記事の内容から最適な型を選ぶ）'

  const byType = new Map<string, PostRecord[]>()
  for (const p of measured) byType.set(p.type, [...(byType.get(p.type) ?? []), p])
  const avg = (ps: PostRecord[], f: (p: PostRecord) => number) => (ps.reduce((a, p) => a + f(p), 0) / ps.length).toFixed(1)
  const lines = [
    `投稿 ${measured.length}件（反応スコア = いいね + 2×(リポスト・返信・引用)）`,
    '',
    '| 型 | 件数 | 平均反応スコア | 平均いいね |',
    '|---|---|---|---|',
    ...[...byType.entries()].map(([t, ps]) => `| ${t} | ${ps.length} | ${avg(ps, engagement)} | ${avg(ps, (p) => p.likes ?? 0)} |`),
    '',
    '反応の多かった投稿（上位3件）と少なかった投稿（下位3件）:',
  ]
  const sorted = [...measured].sort((a, b) => engagement(b) - engagement(a))
  const show = (p: PostRecord) =>
    `- [${p.type}${p.repromote ? '・再告知' : ''}] 反応${engagement(p)}（いいね${p.likes} リポスト${p.reposts} 返信${p.replies}）` +
    (p.articleSessions !== undefined ? ` / 記事へのBluesky流入${p.articleSessions}` : '') +
    `: ${p.text.replace(/\s+/g, ' ').slice(0, 90)}`
  lines.push(...sorted.slice(0, 3).map(show))
  if (sorted.length > 3) lines.push('', ...sorted.slice(-3).map(show))
  if (measured.length < 10) lines.push('', `※ まだ${measured.length}件しかない。差は偶然の可能性が高いので、傾向は参考程度にとどめる。`)
  return lines.join('\n')
}
