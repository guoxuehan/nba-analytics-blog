/**
 * 📈 マーケ担当: SNS のフォロワー数を1日1回記録し、週次レポートに推移と施策を並べる
 *
 * - 記録は Issue「[記録] フォロワー数」（ラベル: マーケ:フォロワー）の本文に、1日1行で足す
 *     - 2026-12-07 bluesky=12 x=34
 * - Bluesky: 公開の API（public.api.bsky.app）から自動で取る（BLUESKY_HANDLE）
 * - X: Buffer の API ではフォロワー数を取れないため、この Issue に社長が「X 123」とコメントした最新の値を使う
 * - 施策（いつ何をしたか）は、本文の「## 施策」に1行ずつ書く。手で足してよい。週次レポートで推移と並べる
 * - SNS 自動投稿のワークフローから毎回呼ばれ、その日（日本時間）の記録がすでにあれば何もしない
 *
 * 使い方: npx tsx scripts/newsroom/followers.ts（DRY_RUN=1 なら記録せずに表示だけ）
 */
import * as path from 'path'
import { createIssue, gh, ghJson, todayJST } from './_lib'

export const FOLLOWERS_LABEL = 'マーケ:フォロワー'
const TITLE = '[記録] フォロワー数'
const DRY_RUN = process.env.DRY_RUN === '1'

export type FollowerRow = { date: string; bluesky: number | null; x: number | null }
export type FollowerLog = { number: number; body: string; rows: FollowerRow[]; events: { date: string; text: string }[] }

const INITIAL_BODY = [
  '> 📈 SNS のフォロワー数の記録です（1日1行、自動）。週次レポートが、この記録と下の「施策」を並べて推移を書きます。',
  '>',
  '> - X の数は自動で取れないため、ときどき（週1回で十分）この Issue に `X 123` のようにコメントしてください。最新の値が使われます',
  '> - 「施策」には、フォロワーに効きそうなことをした日を1行ずつ足してください（形式: `- YYYY-MM-DD 内容`）',
  '',
  '## 施策',
  '- 2026-12-06 X のアカウントを @sa_analytics に改名し、プロフィール・アイコン・ヘッダーを SPORTS ACADEMIA に刷新',
  '- 2026-12-07 X の告知を「1投稿目に図、記事のリンクは返信」の形に変更（Buffer 経由）',
  '- 2026-12-07 試合速報（八村・河村の試合と、その日いちばんの試合）を開始',
  '',
  '## 記録',
].join('\n')

export function parse(number: number, body: string): FollowerLog {
  const rows: FollowerRow[] = []
  const events: { date: string; text: string }[] = []
  let section = ''
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith('## ')) section = line.slice(3).trim()
    const m = line.match(/^- (\d{4}-\d{2}-\d{2}) (.+)$/)
    if (!m) continue
    if (section === '記録') {
      const num = (key: string) => {
        const v = m[2].match(new RegExp(`${key}=(\\d+)`))?.[1]
        return v ? parseInt(v, 10) : null
      }
      rows.push({ date: m[1], bluesky: num('bluesky'), x: num('x') })
    } else if (section === '施策') {
      events.push({ date: m[1], text: m[2].trim() })
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date))
  return { number, body, rows, events }
}

export function loadFollowerLog(): FollowerLog | null {
  const found = ghJson<{ number: number; title: string; body: string }[]>([
    'issue', 'list', '--state', 'open', '--label', FOLLOWERS_LABEL, '--json', 'number,title,body', '--limit', '5',
  ]).find((i) => i.title === TITLE)
  return found ? parse(found.number, found.body) : null
}

async function blueskyFollowers(): Promise<number | null> {
  const handle = process.env.BLUESKY_HANDLE
  if (!handle) return null
  const res = await fetch(`https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(handle)}`)
  if (!res.ok) throw new Error(`Bluesky getProfile ${res.status}`)
  const json = (await res.json()) as { followersCount?: number }
  return json.followersCount ?? null
}

/** 社長が Issue にコメントした X のフォロワー数（いちばん新しいもの） */
function xFromComments(issue: number): { value: number; date: string } | null {
  const repo = process.env.GITHUB_REPOSITORY
  if (!repo) return null
  const comments = ghJson<{ body: string; created_at: string; author_association: string }[]>([
    'api', `repos/${repo}/issues/${issue}/comments?per_page=100`,
  ])
  for (const c of comments.reverse()) {
    if (!['OWNER', 'MEMBER', 'COLLABORATOR'].includes(c.author_association)) continue
    const m = c.body.match(/(?:^|\s)X\s*[:：]?\s*([\d,]+)/i)
    if (m) {
      const date = new Date(new Date(c.created_at).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10)
      return { value: parseInt(m[1].replace(/,/g, ''), 10), date }
    }
  }
  return null
}

async function main() {
  const today = todayJST()
  const log = DRY_RUN ? null : loadFollowerLog()
  if (log?.rows.some((r) => r.date === today)) {
    console.log(`📈 フォロワー数: ${today} は記録済み`)
    return
  }
  const bluesky = await blueskyFollowers().catch((err) => {
    console.warn(`  ⚠️  ${err instanceof Error ? err.message : err}`)
    return null
  })
  // X はコメントで入った値を、入った日以降の行に引き継ぐ（新しいコメントがなければ前の値のまま）
  const x = log ? xFromComments(log.number)?.value ?? null : null
  const line = `- ${today} ${[bluesky !== null ? `bluesky=${bluesky}` : '', x !== null ? `x=${x}` : ''].filter(Boolean).join(' ') || '（取得できず）'}`
  console.log(`📈 フォロワー数: ${line}`)
  if (DRY_RUN) return
  if (!log) {
    gh(['label', 'create', FOLLOWERS_LABEL, '--color', 'c2e0c6', '--description', 'SNS のフォロワー数の記録（1日1行）と施策', '--force'])
    createIssue(TITLE, `${INITIAL_BODY}\n${line}`, [FOLLOWERS_LABEL])
    return
  }
  gh(['issue', 'edit', String(log.number), '--body', `${log.body.trimEnd()}\n${line}`])
}

// 週次レポート（weekly-report.ts）から読み込むときは、記録の処理を動かさない
if (path.basename(process.argv[1] ?? '').startsWith('followers')) {
  main().catch((err) => {
    // フォロワー数が取れなくても、SNS 自動投稿は失敗にしない
    console.warn('⚠️ フォロワー数の記録:', err instanceof Error ? err.message : err)
  })
}

/** 週次レポート用: 直近 days 日の増減と、その間の施策 */
export function followerFacts(days = 7): { facts: string[]; section: string[] } {
  const log = loadFollowerLog()
  if (!log || log.rows.length === 0) return { facts: [], section: [] }
  const since = new Date(Date.now() + 9 * 3600 * 1000 - days * 86400 * 1000).toISOString().slice(0, 10)
  const facts: string[] = []
  for (const key of ['bluesky', 'x'] as const) {
    const withValue = log.rows.filter((r) => r[key] !== null)
    const last = withValue.at(-1)
    if (!last) continue
    const base = [...withValue].reverse().find((r) => r.date <= since)
    const name = key === 'x' ? 'X' : 'Bluesky'
    const diff = base ? ` （${base.date} から ${last[key]! - base[key]! >= 0 ? '+' : ''}${last[key]! - base[key]!}人）` : '（比べる記録がまだない）'
    facts.push(`フォロワー（${name}）: ${last[key]}人${diff}${key === 'x' ? ` ※${last.date} の記録` : ''}`)
  }
  const recentEvents = log.events.filter((e) => e.date > since)
  const section = [
    '## フォロワーの推移と施策',
    `記録: #${log.number}（X の数は、この Issue に \`X 123\` とコメントすると更新されます）`,
    '',
    '| 日付 | Bluesky | X | 施策 |',
    '|---|---|---|---|',
    ...log.rows
      .filter((r) => r.date > since)
      .map((r) => {
        const ev = log.events.filter((e) => e.date === r.date).map((e) => e.text.replace(/\|/g, '｜')).join(' / ')
        return `| ${r.date} | ${r.bluesky ?? '—'} | ${r.x ?? '—'} | ${ev} |`
      }),
    '',
  ]
  if (recentEvents.length) facts.push(`今週の SNS 施策: ${recentEvents.map((e) => `${e.date} ${e.text}`).join(' / ')}`)
  return { facts, section }
}
