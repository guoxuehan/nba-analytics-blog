/**
 * 記事自動生成スクリプト
 * - data/nba-latest.json を読み込み
 * - 3テーマを自動選定（ドラマ型・論争型・ローテーション型）
 * - Claude APIで記事を生成
 * - articles-draft/ に保存
 */
import * as fs from 'fs'
import * as path from 'path'
import * as dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import type { NBALatestData, NBAStandingTeam, GameLeader, PlayerGameStat, GameSummary } from './fetch-nba-data'

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') })

const DATA_DIR = path.resolve(process.cwd(), 'data')
const DRAFT_DIR = path.resolve(process.cwd(), 'articles-draft')
export const MODEL = 'claude-sonnet-5-5'
// 新モデルは思考(thinking)が常にオンで、その分もトークンを使うため余裕を持たせる
export const MAX_TOKENS = 32000
// 思考の深さ。high だと思考だけで上限を使い切ることがあったため medium にする
export const EFFORT = 'medium' as const
// 校正（誤り修正・AIっぽさの除去）に使うモデル
const PROOFREAD_MODEL = 'claude-opus-5-5'
/** 編集長（企画の審査）。何を載せるかの判断はサイトの質を決めるので、上位モデルで行う */
export const EDITOR_MODEL = 'claude-opus-5-5'

// ─── API利用料の記録 ──────────────────────────────────────────────────
// 1Mトークンあたりのドル（入力 / 出力）。料金改定時はここを更新する
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
}
const usageTotals: Record<string, { input: number; output: number }> = {}

export function recordUsage(model: string, usage: Anthropic.Usage): void {
  const t = (usageTotals[model] ??= { input: 0, output: 0 })
  t.input += usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
  t.output += usage.output_tokens
}

export function logUsageSummary(): void {
  let total = 0
  console.log('  API利用量:')
  for (const [model, t] of Object.entries(usageTotals)) {
    const price = PRICES[model]
    const cost = price ? (t.input * price.input + t.output * price.output) / 1_000_000 : 0
    total += cost
    console.log(`    ${model}: 入力 ${t.input.toLocaleString()} / 出力 ${t.output.toLocaleString()} トークン ≈ $${cost.toFixed(3)}`)
  }
  console.log(`    合計 ≈ $${total.toFixed(3)}（この実行分）`)
}
// 1回の実行で作る本数（実測: 生成+校正で1本あたり約0.14ドル。1日1回×3本で月12〜13ドル）
const ARTICLE_COUNT = 3
const LOW_WIN_PCT_THRESHOLD = 0.300

/** 現在のシーズン表記（例: 2026-27）。10月始まりで切り替える */
export function currentSeasonLabel(): string {
  const now = new Date()
  const startYear = now.getMonth() + 1 >= 10 ? now.getFullYear() : now.getFullYear() - 1
  return `${startYear}-${String(startYear + 1).slice(2)}`
}

export type ArticleTheme = {
  id: string
  title: string
  prompt: string
  hasRealData?: boolean
}

// ─── プロンプトルール ─────────────────────────────────────────────────
export const ARTICLE_RULES = `
あなたはNBA分析メディアの書き手だ。試合結果の要約ではなく、1つの問いに答える論考を書く。
読者は日本のNBAファン。データと文脈で、試合を深く理解したい人たちだ。

━━ 1. 筋（もっとも大事） ━━
- 書く前に「この記事の答え」を1文で決めよ。企画に「答え」があれば、それを使う（取材データと食い違うときは、データで言える形に直す）。
- タイトル、リード、各見出し、結論は、すべてその1つの問いと答えを指すこと。途中で問いを替えない。答えと別の論点（「条件を3つ挙げる」など）を足さない。
- 各h2は、答えに近づく1歩にする。見出しだけを順に読んでも、話の筋が追えるようにする。
- 答えに関係しない節・段落は書かない。字数が足りなくても、筋から外れた話や繰り返しで埋めない。
- 段落の頭で、前の段落との関係が分かるようにする（だから／ところが／では／それなら など）。

記事の骨組み（見出し名は内容に合わせて付ける。「仮説」「検証」のような型の名前をそのまま見出しにしない）：
1. リード（3〜4文）：問い（多くの人が信じていること、または素直に予想される答え）を置き、答えを予告する。事実・数字・場面から入る。
2. 根拠（h2を1〜3個）：何と何を、どの数字で比べたか（期間・試合数・定義）。比べた結果を数字で示す。
   - 通念がなぜ信じられているかの説明は、必要なときだけ短く入れる。
3. なぜか・限界（h2を1個）：結果の理由。データで言えないことは仮説として書く。試合数が少ない、1試合だけの比較、データにない要素（負傷・トレードなど）といった限界は**ここで1回だけ**まとめて書く。ほかの節で繰り返さない。
4. 結論（h2を1個）：答えを1〜2文で言い切る（限界を踏まえた範囲で）。最後に読者への問いを置くなら、答えのあとに1文だけ。

━━ 2. 数字 ━━
- 数字は主張の証拠として使う。羅列しない。1つの段落に数字を詰め込みすぎない。
- 取材データにない数字・記録・発言は書かない。選手やコーチの発言は、取材データにある場合だけ引用する。

━━ 3. 文体 ━━
- 一文は50文字以内。短い文だけを続けず、理由や対比は「〜ので」「〜が」でつないでよい。
- 「だ」「である」調。
- 見出しは、その節で言えることを短い文か句で書く（数字のラベルだけの見出しにしない）。
- 同じ構文を3回以上続けない。「〜ではない。〜だ。」の対比、修辞疑問を多用しない。
- 文章構成の説明（「この記事では〜を見ていく」）をしない。

やってはいけないこと：
- 試合結果の時系列での説明、クォーター別の記述
- スタッツの一覧表示
- 「素晴らしい活躍を見せた」のような空虚な褒め言葉
- 同じ注意書き・同じ主張を、節を変えて繰り返すこと

禁止ワード・表現（使うな）：
「〜と言っても過言ではない」「注目に値する」「特筆すべき」
「見逃せない」「〜を物語っている」「〜を如実に示している」
「しかしながら」「とはいえ」「いずれにせよ」「総じて」
「まさに」「実に」「非常に」「極めて」
「深掘りしていこう」「見ていこう」「確認していこう」
「それでは」「さて」で段落を始める
「興味深いことに」「注目すべきは」
「驚異的」「圧倒的」「歴史的」は記事全体で各1回まで
「〜の観点から」「多角的に」「包括的に」「示唆している」
「浮き彫りになった」「このように」で段落を始める

━━ 4. 提出前の自己点検 ━━
次のすべてに「はい」と言えるまで直してから出力せよ。
- 記事の答えを1文で言えるか。タイトル・リード・結論が同じ答えを指しているか。
- 見出しだけを順に読んで、話の筋が分かるか。
- 同じ注意書きや主張を2回以上書いていないか。
- 答えに関係ない節や段落はないか。
- 取材データにない数字を書いていないか。

━━ 5. 出力 ━━
出力フォーマット（必ずこの順番・形式で出力すること）：
---METADATA---
title: （30〜40文字、キーワードを前半に。記事の答えが分かるように）
slug: （英語、ハイフン区切り、キーワード含む）
category: （player_analysis / team_analysis / tactics / data）
tags: （カンマ区切り、5〜7個）
excerpt: （100〜150文字。記事の答えを含める）
---METADATA---
---BODY---
（Markdown形式の記事本文、2,000〜3,000文字）
---BODY---

字数：
- 本文（BODY）は2,000〜3,000文字を目安にする。筋を通して足りないときは、字数を埋めずに短く書いてよい。
- excerptは100文字以上150文字以内。
---XPOST---
（X投稿文3パターン）
---XPOST---

タグのルール：
- 選手名はカタカナ「名・姓」（例：バム・アデバヨ）
- チーム名は日本語通称（例：マイアミ・ヒート）
- 5〜7個

X投稿文：
- パターン1【データ訴求型】、パターン2【議論喚起型】、パターン3【ストーリー型】
- 各280文字以内、#NBA + 関連タグ2〜3個、URLは [URL]
`.trim()

/** 記事の型。hee = 「へー！」記事（データの発見1つを図で見せる短い記事） */
export type ArticleFormat = 'standard' | 'hee'

/** 型ごとの本文の目安（文字数）。品質スコアの満点の範囲でもある */
export const LENGTH_RANGE: Record<ArticleFormat, { min: number; max: number }> = {
  standard: { min: 2000, max: 3000 },
  hee: { min: 1200, max: 1800 },
}

/** 編集部のライター向けの執筆ルール。型に合わせて字数を差し替え、X投稿文の出力は外す（マーケ担当が公開時に作る） */
export function articleRules(format: ArticleFormat): string {
  let rules = ARTICLE_RULES.replace(/---XPOST---[\s\S]*?---XPOST---\n?/, '').replace(/\nX投稿文：[\s\S]*$/, '')
  if (format === 'hee') {
    rules = rules
      .replace('（Markdown形式の記事本文、2,000〜3,000文字）', '（Markdown形式の記事本文、1,200〜1,800文字）')
      .replace(
        '- 本文（BODY）は2,000〜3,000文字を目安にする。筋を通して足りないときは、字数を埋めずに短く書いてよい。',
        '- この記事は「へー！」記事。本文（BODY）は1,200〜1,800文字。主役は図で、文章は問い→根拠→なぜか→結論の筋道に絞る。背景説明・繰り返し・一般論で字数を埋めない。',
      )
  }
  return rules.trim()
}

// ─── 実データ使用指示（ゲームデータあり記事のみ付与）─────────────────
export const REAL_DATA_INSTRUCTION = `
【データ利用規則・厳守】
以下のデータは本日取得した最新の実測値です。
このデータのみを使用し、推定値・予測値は絶対に使わないこと。
データに含まれない選手のシーズン平均・過去スタッツ等は記載しないこと。
数字は提供されたものをそのまま使用し、切り捨て・四捨五入・補正をしないこと。
`.trim()

// ─── 日本人読者注目チーム・選手 ──────────────────────────────────────

const JAPAN_INTEREST_TEAMS: { abbr: string; priority: number; ja: string }[] = [
  { abbr: 'LAL', priority: 3, ja: 'ロサンゼルス・レイカーズ' },
  { abbr: 'GSW', priority: 3, ja: 'ゴールデンステート・ウォリアーズ' },
  { abbr: 'SAS', priority: 3, ja: 'サンアントニオ・スパーズ' },
  { abbr: 'BOS', priority: 2, ja: 'ボストン・セルティックス' },
  { abbr: 'OKC', priority: 2, ja: 'オクラホマシティ・サンダー' },
  { abbr: 'DET', priority: 2, ja: 'デトロイト・ピストンズ' },
]

const JAPAN_INTEREST_PLAYERS: { en: string; ja: string }[] = [
  { en: 'LeBron',              ja: 'レブロン・ジェームズ' },
  { en: 'Curry',               ja: 'ステフィン・カリー' },
  { en: 'Wembanyama',          ja: 'ビクター・ウェンバンヤマ' },
  { en: 'Doncic',              ja: 'ルカ・ドンチッチ' },
  { en: 'Hachimura',           ja: '八村塁' },
  { en: 'Gilgeous-Alexander',  ja: 'シェイ・ギルジャス＝アレクサンダー' },
]

// ─── 直近記事（重複チェック用）────────────────────────────────────────

export type RecentArticle = {
  slug: string
  title: string
  tags: string[]
  category?: string
  published_at: string | null
}

export async function fetchRecentArticles(): Promise<RecentArticle[]> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!supabaseUrl || !supabaseKey) return []

  try {
    const supabase = createClient(supabaseUrl, supabaseKey)
    // 14日間に拡張（チーム7日・テーマ5日・タンキング月2回チェック用）
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString()
    const { data } = await supabase
      .from('articles')
      .select('slug, title, tags, category, published_at')
      .gte('published_at', since)
      .order('published_at', { ascending: false })
    return (data as RecentArticle[]) ?? []
  } catch {
    return []
  }
}

// ─── 重複チェックヘルパー ─────────────────────────────────────────────

/** title+tags にキーワードが含まれる記事が直近N日以内にあるか */
function wasRecentlyCovered(
  keywords: string[],
  recentArticles: RecentArticle[],
  withinDays: number,
): boolean {
  const cutoffMs = Date.now() - withinDays * 24 * 60 * 60 * 1000
  return recentArticles.some((article) => {
    const pubMs = article.published_at ? new Date(article.published_at).getTime() : 0
    if (pubMs < cutoffMs) return false
    const text = `${article.title} ${article.tags.join(' ')}`
    return keywords.some((kw) => text.toLowerCase().includes(kw.toLowerCase()))
  })
}

/** title にチーム名が含まれる記事が直近N日以内にあるか */
function wasTeamInTitle(
  teamName: string,
  recentArticles: RecentArticle[],
  withinDays: number,
): boolean {
  const cutoffMs = Date.now() - withinDays * 24 * 60 * 60 * 1000
  return recentArticles.some((article) => {
    const pubMs = article.published_at ? new Date(article.published_at).getTime() : 0
    return pubMs >= cutoffMs && article.title.toLowerCase().includes(teamName.toLowerCase())
  })
}

/** slug にパターンが含まれる記事が直近N日以内にあるか */
function wasSlugPatternCovered(
  patterns: string[],
  recentArticles: RecentArticle[],
  withinDays: number,
): boolean {
  const cutoffMs = Date.now() - withinDays * 24 * 60 * 60 * 1000
  return recentArticles.some((article) => {
    const pubMs = article.published_at ? new Date(article.published_at).getTime() : 0
    return (
      pubMs >= cutoffMs &&
      patterns.some((p) => article.slug.toLowerCase().includes(p.toLowerCase()))
    )
  })
}

/** title+tags+slug にキーワードが含まれる記事数を数える */
function countKeywordArticles(
  keywords: string[],
  recentArticles: RecentArticle[],
  withinDays: number,
): number {
  const cutoffMs = Date.now() - withinDays * 24 * 60 * 60 * 1000
  return recentArticles.filter((article) => {
    const pubMs = article.published_at ? new Date(article.published_at).getTime() : 0
    if (pubMs < cutoffMs) return false
    const text = `${article.title} ${article.tags.join(' ')} ${article.slug}`.toLowerCase()
    return keywords.some((kw) => text.includes(kw.toLowerCase()))
  }).length
}

/** 勝率が threshold 以下のチーム名一覧を返す */
/** 開幕直後は試合数が少なく、勝率や順位がまだ意味を持たない */
const MIN_GAMES_FOR_STANDINGS = 10

export function isEarlySeason(standings: StandingsData): boolean {
  const maxGames = Math.max(0, ...[...standings.east, ...standings.west].map((t) => t.wins + t.losses))
  return maxGames < MIN_GAMES_FOR_STANDINGS
}

function getLowWinPctTeamNames(
  standings: StandingsData | null,
  threshold: number,
): string[] {
  if (!standings || isEarlySeason(standings)) return []
  return [...standings.east, ...standings.west]
    .filter((t) => t.winPct <= threshold)
    .map((t) => `${t.teamCity} ${t.teamName}`)
}

// ─── 選手スタッツのフォーマット ──────────────────────────────────────

/** 勝者の得点を先にしたスコア（例: 131-106）。ホーム/アウェイ順だと勝敗を取り違えやすい */
export function winScore(g: GameSummary): string {
  const homeWon = g.winner === g.homeTeam
  return homeWon ? `${g.homeScore}-${g.awayScore}` : `${g.awayScore}-${g.homeScore}`
}

/** 勝敗が誤読されない試合結果の文（例: Minnesota Timberwolves（アウェイ）がMiami Heat（ホーム）に131-106で勝利） */
export function resultText(g: GameSummary): string {
  const homeWon = g.winner === g.homeTeam
  const winner = homeWon ? `${g.homeTeam}（ホーム）` : `${g.awayTeam}（アウェイ）`
  const loser = homeWon ? `${g.awayTeam}（アウェイ）` : `${g.homeTeam}（ホーム）`
  return `${winner}が${loser}に${winScore(g)}で勝利`
}

export function formatLeaders(
  leaders: { home: GameLeader[]; away: GameLeader[] } | undefined,
  homeTeam: string,
  awayTeam: string,
): string {
  if (!leaders) return ''

  function formatSide(side: GameLeader[], teamName: string): string {
    if (side.length === 0) return ''
    const parts = side.map((l) => {
      const label = l.stat === 'pts' ? '得点' : l.stat === 'reb' ? 'リバウンド' : 'アシスト'
      return `${l.playerName}（${label}${l.value}）`
    })
    return `${teamName}: ${parts.join('、')}`
  }

  const parts = [
    formatSide(leaders.home, homeTeam),
    formatSide(leaders.away, awayTeam),
  ].filter(Boolean)
  return parts.length > 0 ? `\n主要選手スタッツ: ${parts.join(' / ')}` : ''
}

// ─── standings.json の読み込み ────────────────────────────────────────

export type StandingsData = {
  season: string
  east: NBAStandingTeam[]
  west: NBAStandingTeam[]
}

export function loadStandings(): StandingsData | null {
  const p = path.join(DATA_DIR, 'standings.json')
  if (!fs.existsSync(p)) return null
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8')) as StandingsData
  } catch {
    return null
  }
}

// ─── テーマ1: ドラマ型（昨夜の試合から「物語」を探す）────────────────

function buildDramaTheme(
  games: GameSummary[],
  date: string,
  recentArticles: RecentArticle[],
): ArticleTheme | null {
  if (games.length === 0) return null

  // チームタイトル重複チェック
  function isTeamBlocked(homeTeam: string, awayTeam: string): boolean {
    if (wasTeamInTitle(homeTeam, recentArticles, 7)) {
      console.log(`  除外候補（ドラマ）: ${homeTeam} → 直近7日以内にタイトルに同チーム記事あり`)
      return true
    }
    if (wasTeamInTitle(awayTeam, recentArticles, 7)) {
      console.log(`  除外候補（ドラマ）: ${awayTeam} → 直近7日以内にタイトルに同チーム記事あり`)
      return true
    }
    return false
  }

  // 全試合の最高得点を収集
  type ScoringHero = { player: string; pts: number; game: GameSummary }
  const heroes: ScoringHero[] = []
  for (const g of games) {
    for (const side of ['home', 'away'] as const) {
      const leaders = g.leaders?.[side] ?? []
      const ptsLeader = leaders.find((l) => l.stat === 'pts')
      if (ptsLeader) heroes.push({ player: ptsLeader.playerName, pts: ptsLeader.value, game: g })
    }
  }
  heroes.sort((a, b) => b.pts - a.pts)

  // 優先a: 個人のマイルストーン候補（38点以上 = キャリアハイ水準）
  for (const milestoneHero of heroes.filter((h) => h.pts >= 38)) {
    const g = milestoneHero.game
    if (isTeamBlocked(g.homeTeam, g.awayTeam)) continue
    const leadersText = formatLeaders(g.leaders, g.homeTeam, g.awayTeam)
    return {
      id: 'drama',
      title: `${milestoneHero.player} ${milestoneHero.pts}点の夜`,
      hasRealData: true,
      prompt:
        `${date}のNBA、${resultText(g)}。` +
        `${milestoneHero.player}が${milestoneHero.pts}得点を記録しました。` +
        leadersText +
        `\n\nこの数字の「意味」を書け。` +
        `単なるキャリアハイの報告ではなく、この選手がこの夜にたどり着くまでの文脈、` +
        `この得点がNBAの歴史の中でどこに位置づけられるのか、` +
        `そしてこれが「始まり」なのか「頂点」なのかを論じてください。`,
    }
  }

  // 優先b: 大逆転の可能性（アウェイチームが10点差以上で勝利）
  const bigAwayWins = games
    .filter((g) => g.winner === g.awayTeam && g.scoreDiff >= 10)
    .sort((a, b) => b.scoreDiff - a.scoreDiff)
  for (const bigAwayWin of bigAwayWins) {
    if (isTeamBlocked(bigAwayWin.homeTeam, bigAwayWin.awayTeam)) continue
    const leadersText = formatLeaders(bigAwayWin.leaders, bigAwayWin.homeTeam, bigAwayWin.awayTeam)
    return {
      id: 'drama',
      title: `${bigAwayWin.winner}がアウェイで${bigAwayWin.scoreDiff}点差の勝利`,
      hasRealData: true,
      prompt:
        `${date}のNBA、アウェイの${bigAwayWin.winner}がホームの${bigAwayWin.homeTeam}を` +
        `${bigAwayWin.awayScore}-${bigAwayWin.homeScore}（${bigAwayWin.scoreDiff}点差）で下しました。` +
        leadersText +
        `\n\nこの試合の「ドラマ」を書け。` +
        `ホームアドバンテージが機能しなかった理由、アウェイチームが何を持っていたのか、` +
        `この勝利が両チームにとってシーズンの文脈でどんな意味を持つのかを論じてください。`,
    }
  }

  // 優先c: 異常スタッツ（35点以上）
  for (const topHero of heroes.filter((h) => h.pts >= 35)) {
    const g = topHero.game
    if (isTeamBlocked(g.homeTeam, g.awayTeam)) continue
    const leadersText = formatLeaders(g.leaders, g.homeTeam, g.awayTeam)
    return {
      id: 'drama',
      title: `${topHero.player}の${topHero.pts}点`,
      hasRealData: true,
      prompt:
        `${date}のNBA、${resultText(g)}。` +
        `${topHero.player}が${topHero.pts}得点を記録しました。` +
        leadersText +
        `\n\nこの夜の「異常さ」を書け。` +
        `この数字が何を意味し、このパフォーマンスがどれほど稀なものかを、` +
        `読者が思わず誰かに話したくなるような1つの切り口で論じてください。`,
    }
  }

  // 優先d: 接戦のドラマ（重複チェック付き）
  const closeGames = games.filter((g) => g.scoreDiff <= 5).sort((a, b) => a.scoreDiff - b.scoreDiff)
  for (const g of closeGames) {
    if (isTeamBlocked(g.homeTeam, g.awayTeam)) continue
    const loser = g.homeTeam === g.winner ? g.awayTeam : g.homeTeam
    const leadersText = formatLeaders(g.leaders, g.homeTeam, g.awayTeam)
    return {
      id: 'drama',
      title: `${g.winner}が${winScore(g)}の死闘を制す`,
      hasRealData: true,
      prompt:
        `${date}のNBA、${g.winner}が${loser}を${winScore(g)}（${g.scoreDiff}点差）で下しました。` +
        leadersText +
        `\n\nこの試合の「緊張の中身」を書け。` +
        `点差ではなく、勝者と敗者を分けた1つの決断・1つのプレー・1人の判断を特定し、` +
        `それがなぜ起きたのかを論じてください。`,
    }
  }

  // フォールバック: 重複チェックを無視して最も印象的な試合（候補が尽きた場合）
  const bigWin = games.reduce((prev, cur) => (cur.scoreDiff > prev.scoreDiff ? cur : prev))
  const loser = bigWin.homeTeam === bigWin.winner ? bigWin.awayTeam : bigWin.homeTeam
  const leadersText = formatLeaders(bigWin.leaders, bigWin.homeTeam, bigWin.awayTeam)
  console.log(`  ⚠️  ドラマテーマ: 全候補が重複チェックに引っかかりフォールバックを使用`)
  return {
    id: 'drama',
    title: `${bigWin.winner}が${loser}を圧倒した夜`,
    hasRealData: true,
    prompt:
      `${date}のNBA、${bigWin.winner}が${loser}を${winScore(bigWin)}（${bigWin.scoreDiff}点差）で下しました。` +
      leadersText +
      `\n\nこの勝利の「本質」を書け。` +
      `スコアの背後に何があったのか、この試合が両チームのシーズンにどんな意味を持つのかを、` +
      `コラムニストの視点から論じてください。`,
  }
}

// ─── テーマ2: 論争型（日本人注目チーム・選手への「問い」）────────────

function buildDebateTheme(
  data: NBALatestData,
  standings: StandingsData | null,
  recentArticles: RecentArticle[],
  date: string,
): ArticleTheme | null {
  const { games } = data

  type Candidate = {
    game: GameSummary | null
    team: string
    teamAbbr: string
    priority: number
    playerFocus?: string
    debateAngle: string
  }
  const candidates: Candidate[] = []

  for (const game of games) {
    for (const side of ['home', 'away'] as const) {
      const abbr = side === 'home' ? game.homeTeamAbbr : game.awayTeamAbbr
      const teamName = side === 'home' ? game.homeTeam : game.awayTeam
      const teamDef = JAPAN_INTEREST_TEAMS.find((t) => t.abbr === abbr)

      if (teamDef) {
        // チーム名がタイトルに含まれる記事を7日間除外
        if (wasTeamInTitle(teamDef.ja, recentArticles, 7)) {
          console.log(`  除外（論争・チーム）: ${teamDef.ja} → 直近7日以内にタイトルに同チーム記事あり`)
          continue
        }
        if (wasTeamInTitle(teamName, recentArticles, 7)) {
          console.log(`  除外（論争・チーム）: ${teamName} → 直近7日以内にタイトルに同チーム記事あり`)
          continue
        }

        let priority = teamDef.priority
        let playerFocus: string | undefined

        const leaders = game.leaders?.[side] ?? []
        for (const player of JAPAN_INTEREST_PLAYERS) {
          if (leaders.some((l) => l.playerName.includes(player.en))) {
            priority += 2
            playerFocus = player.ja
            break
          }
        }

        // 論争の切り口を自動生成
        const won = game.winner === teamName
        const debateAngle = playerFocus
          ? `${playerFocus}は今季MVP候補に入るべきか？昨夜の試合（${resultText(game)}）を起点に論じてください。`
          : won
          ? `${teamName}は本当に優勝候補か？昨夜の勝利で強さを見せたが、プレーオフで崩れる可能性を含めて論じてください。`
          : `${teamName}はこのまま沈むのか？昨夜の敗北（${resultText(game)}）が示すチームの本質的な問題を論じてください。`

        candidates.push({ game, team: teamName, teamAbbr: abbr, priority, playerFocus, debateAngle })
      }
    }

    // 注目チームがなくても注目選手がいれば拾う
    if (!candidates.some((c) => c.game?.id === game.id)) {
      for (const side of ['home', 'away'] as const) {
        const leaders = game.leaders?.[side] ?? []
        for (const player of JAPAN_INTEREST_PLAYERS) {
          const found = leaders.find((l) => l.playerName.includes(player.en))
          if (!found) continue
          if (wasRecentlyCovered([player.ja, player.en], recentArticles, 7)) {
            console.log(`  除外（論争・選手）: ${player.ja} → 直近7日以内に同選手記事あり`)
            continue
          }
          const team = side === 'home' ? game.homeTeam : game.awayTeam
          const teamAbbr = side === 'home' ? game.homeTeamAbbr : game.awayTeamAbbr
          candidates.push({
            game,
            team,
            teamAbbr,
            priority: 2,
            playerFocus: player.ja,
            debateAngle: `${player.ja}は今何者か？昨夜の試合（${resultText(game)}）を踏まえ、この選手の現在地と可能性を論争的な視点で論じてください。`,
          })
          break
        }
      }
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.priority - a.priority)
    const best = candidates[0]
    const loser = best.game
      ? (best.game.homeTeam === best.game.winner ? best.game.awayTeam : best.game.homeTeam)
      : ''
    const leadersText = best.game
      ? formatLeaders(best.game.leaders, best.game.homeTeam, best.game.awayTeam)
      : ''

    const matchContext = best.game
      ? `${date}のNBA、${best.game.winner}が${loser}を${winScore(best.game)}で下しました。${leadersText}\n\n`
      : `${date}時点のNBAシーズン。\n\n`

    return {
      id: `debate-${best.teamAbbr.toLowerCase()}`,
      title: best.playerFocus
        ? `${best.playerFocus}論争──今、問われていること`
        : `${best.team}への問い──このチームは本物か`,
      hasRealData: !!best.game,
      prompt:
        matchContext +
        `${best.debateAngle}\n\n` +
        `記事は「議論」として書け。一方的な賞賛でも批判でもない。` +
        `賛成派と反対派の両方の論拠を示し、最後にコラムニストとして自分の立場を明確にしてください。` +
        `日本のNBAファンが「わかる、この問いは重要だ」と感じる切り口で。`,
    }
  }

  // 昨夜の試合に注目チームがない → 順位表から論争ネタを生成
  if (standings) {
    const sortedTeams = [...JAPAN_INTEREST_TEAMS].sort((a, b) => b.priority - a.priority)
    for (const teamDef of sortedTeams) {
      if (wasTeamInTitle(teamDef.ja, recentArticles, 7)) {
        console.log(`  除外（論争・順位表）: ${teamDef.ja} → 直近7日以内にタイトルに同チーム記事あり`)
        continue
      }
      const allTeams = [...standings.east, ...standings.west]
      const standTeam = allTeams.find((t) => t.teamId === teamDef.abbr)
      if (!standTeam) continue
      const conf = standTeam.conference === 'East' ? '東' : '西'
      const winPctStr = (standTeam.winPct * 100).toFixed(1)
      const early = isEarlySeason(standings)
      return {
        id: `debate-${teamDef.abbr.toLowerCase()}`,
        title: early
          ? `${teamDef.ja}は優勝できるか──開幕直後に問う本当の実力`
          : `${teamDef.ja}は優勝できるか──勝率${winPctStr}%が語ること`,
        prompt:
          `${date}時点、${standTeam.teamCity} ${standTeam.teamName}は${standTeam.wins}勝${standTeam.losses}敗（勝率${winPctStr}%）で${conf}地区${standTeam.rank}位です。\n\n` +
          (early
            ? `※ シーズン開幕直後で試合数が少ないため、勝率や順位を論拠の中心にしないこと。昨季の実績とオフシーズンの補強を主な根拠にすること。\n\n`
            : '') +
          `「このチームは本当に優勝候補か」という問いに答えてください。\n` +
          `楽観論と悲観論の両方を展開し、最後にコラムニストとして断言してください。` +
          `日本のNBAファンが最も注目するチームとして、ロスター構成・戦術・メンタリティの3軸で論じてください。`,
      }
    }
  }

  return null
}

// ─── テーマ3: ローテーション型（曜日別テーマ）──────────────────────────

type RotationEntry = {
  dow: number
  label: string
  type: string
  keywords: string[]       // 重複チェック用キーワード（title+tags）
  slugPatterns: string[]   // スラッグパターン重複チェック
  dedupDays: number
  build: (data: NBALatestData, standings: StandingsData | null, date: string) => ArticleTheme
}

const ROTATION_SCHEDULE: RotationEntry[] = [
  {
    dow: 0, // 日曜
    label: '日曜：週間ベスト',
    type: 'weekly-best',
    keywords: ['週間ベスト', '週間MVP', 'ベストプレー', 'weekly best'],
    slugPatterns: ['weekly-best', 'week-in-review'],
    dedupDays: 7,
    build: (data, _standings, date) => {
      const gamesSummary =
        data.games.length > 0
          ? data.games
              .map((g) => {
                const pts = [...(g.leaders?.home ?? []), ...(g.leaders?.away ?? [])]
                  .filter((l) => l.stat === 'pts')
                  .map((l) => `${l.playerName} ${l.value}pts`)
                  .join(', ')
                return `${g.homeTeam} ${g.homeScore} vs ${g.awayTeam} ${g.awayScore}${pts ? ` (${pts})` : ''}`
              })
              .join('\n')
          : 'データなし'
      return {
        id: 'weekly-best',
        title: `今週のNBAベストパフォーマンス──誰が最も輝いたか`,
        hasRealData: data.games.length > 0,
        prompt:
          `${date}週のNBA。直近の試合結果：\n${gamesSummary}\n\n` +
          `今週最も印象に残ったパフォーマンスTOP3を選べ。` +
          `選出理由を「数字の大きさ」ではなく「文脈と意味」で説明せよ。` +
          `この週のMVP候補は誰か、コラムニストとして断言し、その根拠を述べよ。` +
          `読者が「そうか、あの試合はそういう意味があったのか」と気づく視点で書け。`,
      }
    },
  },
  {
    dow: 1, // 月曜
    label: '月曜：戦術分析',
    type: 'tactics',
    keywords: ['戦術', 'tactics', 'ディフェンス戦略', 'オフェンス戦略', 'プレーセット'],
    slugPatterns: ['tactics', 'defense-scheme', 'offensive-system'],
    dedupDays: 5,
    build: (data, _standings, date) => {
      const gamesSummary =
        data.games.length > 0
          ? data.games.map((g) => `${g.homeTeam} ${g.homeScore} vs ${g.awayTeam} ${g.awayScore}`).join(', ')
          : 'データなし'
      return {
        id: 'tactics',
        title: `NBAの戦術進化──直近の試合が示す新潮流`,
        hasRealData: data.games.length > 0,
        prompt:
          `${date}のNBA試合: ${gamesSummary}\n\n` +
          `直近の試合データから、最も興味深い戦術的パターンを1つ特定し詳しく分析せよ。` +
          `特定のプレーセット、ディフェンスシステム、またはマッチアップ戦略に焦点を当てよ。` +
          `「なぜこの戦術が機能したのか／しなかったのか」を、` +
          `コーチングの決断・選手の適性・相手チームの対応という3つの軸で論じろ。` +
          `結論として「NBAの戦術がどこへ向かっているか」を断言せよ。`,
      }
    },
  },
  {
    dow: 2, // 火曜
    label: '火曜：歴代比較',
    type: 'legend-compare',
    keywords: ['歴代', 'レジェンド', '比較', 'legend', 'greatest'],
    slugPatterns: ['vs-legend', 'greatest', 'all-time', 'comparison'],
    dedupDays: 5,
    build: (_data, _standings, date) => ({
      id: 'legend-compare',
      title: `現役スターとレジェンドの比較──時代を超えた問い`,
      hasRealData: false,
      prompt:
        `${date}のNBAシーズンを踏まえ、現役スターとNBAレジェンドを1対1で比較せよ。` +
        `単なるスタッツ比較ではなく、プレーの質・時代背景・チームへの影響・` +
        `勝利へのコントリビューションを含めた本質的な議論を展開せよ。` +
        `比較するペアは日本のNBAファンが最も関心を持つ組み合わせを選べ（例：レブロン vs マジック、カリー vs レジー・ミラー等）。` +
        `最終的に「現役選手はレジェンドを超えたのか」という問いに答えよ。`,
    }),
  },
  {
    dow: 3, // 水曜
    label: '水曜：制度・ルール',
    type: 'rules',
    keywords: ['CBA', '65試合', 'ルール問題', '制度', '契約問題', 'ドラフト制度'],
    slugPatterns: ['cba', 'rule-change', 'draft-system', 'max-contract', '65-game'],
    dedupDays: 5,
    build: (data, standings, date) => {
      const standingsSummary = standings
        ? `東1位: ${standings.east[0]?.teamCity} ${standings.east[0]?.teamName} (${standings.east[0]?.wins}W-${standings.east[0]?.losses}L), ` +
          `西1位: ${standings.west[0]?.teamCity} ${standings.west[0]?.teamName} (${standings.west[0]?.wins}W-${standings.west[0]?.losses}L)`
        : 'データなし'
      return {
        id: 'nba-rules',
        title: `NBAの制度的矛盾──誰も語らない本質的な問題`,
        hasRealData: standings !== null,
        prompt:
          `${date}時点のNBA。順位: ${standingsSummary}\n\n` +
          `NBAの制度・ルール・CBAに関する問題を1つ選び、その矛盾や弊害を批評的に論じよ。\n\n` +
          `【選択可能なトピック】\n` +
          `・65試合出場ルールの矛盾──プレイタイム制限は誰を守り、誰を傷つけるか\n` +
          `・NBAドラフト制度の公平性──同じ負け方でも評価が変わる理由\n` +
          `・最大契約の弊害──スーパースターに払いすぎるとチームはどうなるか\n` +
          `・ロードマネジメント問題──「休養」はファンへの裏切りか、選手保護か\n` +
          `・NBAの審判制度──判定基準の一貫性欠如は構造的問題か\n` +
          `・トレードデッドライン制度の限界──なぜ大型トレードは成立しにくくなったか\n\n` +
          `※ タンキング戦略を主題にしないこと。\n\n` +
          `選んだトピックを現在のシーズン状況と接続させ、` +
          `「制度を変えるべきか、変えるならどう変えるか」をコラムニストとして断言せよ。`,
      }
    },
  },
  {
    dow: 4, // 木曜
    label: '木曜：若手・ルーキー',
    type: 'rookie',
    keywords: ['ルーキー', '若手', 'ドラフト候補', '新人', '次世代'],
    slugPatterns: ['rookie', 'young-star', 'next-gen', 'draft-prospect'],
    dedupDays: 5,
    build: (data, standings, date) => {
      const gamesSummary =
        data.games.length > 0
          ? data.games.map((g) => `${g.homeTeam} vs ${g.awayTeam}`).join(', ')
          : ''
      // 開幕直後は「今季成長した」と言える材料がないため、ブレイク候補の展望にする
      if (standings && isEarlySeason(standings)) {
        return {
          id: 'young-star',
          title: `NBAの次世代──今季ブレイクを期待したい若手は誰か`,
          prompt:
            `${date}、NBAの${standings.season}シーズンが開幕したばかりです。\n\n` +
            `今季ブレイクが期待される若手選手（25歳以下）を1人選び、その理由を論じよ。` +
            `根拠は昨季までの歩みとプレースタイル、オフシーズンの環境変化に置くこと。` +
            `今季の成績はまだ出ていないため、今季のスタッツや具体的な数字を作って書かないこと。` +
            `「この選手はNBAのどんな問題を解決できるか」という視点で、将来像をコラムニストとして描け。` +
            `日本のNBAファンが「この選手を追いかけたい」と思わせる切り口で書け。`,
        }
      }
      return {
        id: 'young-star',
        title: `NBAの次世代──今シーズン最も成長した若手は誰か`,
        hasRealData: data.games.length > 0,
        prompt:
          `${date}のNBAシーズン${gamesSummary ? `（直近試合: ${gamesSummary}）` : ''}。\n\n` +
          `今シーズン最も成長した若手選手（25歳以下）を1人特定し、その成長の本質を論じよ。` +
          `数字の伸びではなく、プレースタイルの変化・精神的成熟・チームへの影響を描写せよ。` +
          `「この選手はNBAのどんな問題を解決できるか」という視点で、` +
          `その選手の将来像をコラムニストとして描け。` +
          `日本のNBAファンが「この選手を追いかけたい」と思わせる切り口で書け。`,
      }
    },
  },
  {
    dow: 5, // 金曜
    label: '金曜：予想・シミュレーション',
    type: 'prediction',
    keywords: ['プレーオフ予想', 'トレード予想', 'シミュレーション', '優勝予想'],
    slugPatterns: ['playoff-prediction', 'trade-speculation', 'championship-odds'],
    dedupDays: 5,
    build: (_data, standings, date) => {
      const standingsSummary = standings
        ? [
            `東: ${standings.east.slice(0, 4).map((t) => `${t.teamCity} ${t.teamName} (${t.wins}W)`).join(', ')}`,
            `西: ${standings.west.slice(0, 4).map((t) => `${t.teamCity} ${t.teamName} (${t.wins}W)`).join(', ')}`,
          ].join('\n')
        : 'データなし'
      const earlyNote = standings && isEarlySeason(standings)
        ? '\n※ シーズン開幕直後のため、順位はまだ参考程度。昨季の実績とオフシーズンの補強を主な根拠にすること。\n'
        : ''
      return {
        id: 'playoff-prediction',
        title: `プレーオフを制するのは誰か──3チームに絞る予想`,
        hasRealData: standings !== null,
        prompt:
          `${date}時点のNBAプレーオフ展望。\n現在の順位（抜粋）:\n${standingsSummary}\n${earlyNote}\n` +
          `チャンピオンシップコンテンダーを3チームに絞り、それぞれの「勝つシナリオ」と` +
          `「崩れるシナリオ」を具体的に論じよ。` +
          `プレーオフの洗礼・負傷リスク・マッチアップの相性・ホームコートアドバンテージを考慮せよ。` +
          `最後に1チームに絞り「このチームが優勝する」と断言し、その根拠を述べよ。` +
          `読者が「この予想は面白い、外れたとしても論拠がある」と感じる記事にせよ。`,
      }
    },
  },
  {
    dow: 6, // 土曜
    label: '土曜：カルチャー',
    type: 'culture',
    keywords: ['SNS', 'ファン文化', 'NBAビジネス', 'メンタルヘルス', 'スーパーチーム'],
    slugPatterns: ['culture', 'social-media', 'nba-business', 'mental-health', 'superteam'],
    dedupDays: 5,
    build: (_data, _standings, date) => ({
      id: 'culture',
      title: `NBAを「競技」から「文化」へ──現代バスケットボールの本質`,
      hasRealData: false,
      prompt:
        `${date}のNBAシーズンを踏まえ、以下のテーマから1つ選び、` +
        `NBAが単なるスポーツを超えた文化現象であることを論じよ。\n\n` +
        `【選択可能なトピック】\n` +
        `・NBAとメンタルヘルス──休養を選んだ選手への批判は正当か\n` +
        `・スーパーチーム時代の終焉──なぜ1強支配は続かなくなったのか\n` +
        `・NBAとSNS──選手の「ブランド化」はゲームをどう変えたか\n` +
        `・NBAのグローバル化──なぜ世界中の選手がNBAを目指すのか\n` +
        `・ファン文化の変容──SNS時代のNBAファンは選手に何を求めるのか\n` +
        `・NBAのビジネスモデル──30チームのフランチャイズ価値が上がり続ける理由\n\n` +
        `一般的なニュースサイトには書けない、構造的・批評的な視点で。` +
        `最後に「NBAは10年後どうなっているか」という問いを読者に投げかけて締めよ。`,
    }),
  },
]

function buildRotationTheme(
  data: NBALatestData,
  standings: StandingsData | null,
  recentArticles: RecentArticle[],
  date: string,
): { theme: ArticleTheme; logs: string[] } {
  const logs: string[] = []
  const dayOfWeek = new Date().getDay() // 0=Sun...6=Sat

  // タンキング月2回制限チェック
  const tankingKeywords = ['タンキング', 'tank', 'tanking']
  const tankCount30 = countKeywordArticles(tankingKeywords, recentArticles, 30)
  if (tankCount30 >= 2) {
    logs.push(`⚠️  タンキング記事を制限中（直近30日: ${tankCount30}件 / 月2件まで）`)
  }

  // 低勝率チーム週1回制限チェック
  const lowWinPctTeams = getLowWinPctTeamNames(standings, LOW_WIN_PCT_THRESHOLD)
  const lowTeamCount7 = lowWinPctTeams.length > 0
    ? countKeywordArticles(lowWinPctTeams, recentArticles, 7)
    : 0
  if (lowTeamCount7 >= 1) {
    logs.push(`⚠️  下位チーム（勝率${(LOW_WIN_PCT_THRESHOLD * 100).toFixed(0)}%以下）記事を制限中（直近7日: ${lowTeamCount7}件）`)
  }

  // 本日の曜日から順にローテーションを試みる
  const order = Array.from({ length: 7 }, (_, i) => (dayOfWeek + i) % 7)

  for (const dow of order) {
    const entry = ROTATION_SCHEDULE.find((e) => e.dow === dow)
    if (!entry) continue

    // テーマキーワードの重複チェック（N日以内）
    if (wasRecentlyCovered(entry.keywords, recentArticles, entry.dedupDays)) {
      logs.push(`除外（${entry.label}）: 直近${entry.dedupDays}日以内に同テーマキーワード記事あり`)
      continue
    }

    // スラッグパターンの重複チェック（7日以内）
    if (wasSlugPatternCovered(entry.slugPatterns, recentArticles, 7)) {
      logs.push(`除外（${entry.label}）: 直近7日以内に同スラッグパターン記事あり`)
      continue
    }

    logs.push(`選択: ${entry.label}（${date}）`)
    return { theme: entry.build(data, standings, date), logs }
  }

  // 全曜日が重複 → 本日の曜日を強制使用
  const fallbackEntry = ROTATION_SCHEDULE.find((e) => e.dow === dayOfWeek)!
  logs.push(`⚠️  全ローテーションテーマが重複 → ${fallbackEntry.label}を強制選択`)
  return { theme: fallbackEntry.build(data, standings, date), logs }
}

// ─── 順位表フォールバックテーマ ──────────────────────────────────────

function standingsThemes(standings: StandingsData, date: string): ArticleTheme[] {
  const themes: ArticleTheme[] = []
  // 開幕直後に「1勝0敗で首位の理由」のような記事を作らない
  if (isEarlySeason(standings)) return themes
  const { east, west } = standings

  const eastFirst = east[0]
  if (eastFirst) {
    themes.push({
      id: 'east-leader',
      title: `${eastFirst.teamCity} ${eastFirst.teamName}が東地区首位でいられる理由`,
      prompt:
        `${date}時点、${eastFirst.teamCity} ${eastFirst.teamName}が東地区首位（${eastFirst.wins}勝${eastFirst.losses}敗・勝率${(eastFirst.winPct * 100).toFixed(1)}%）に立っています。\n\n` +
        `「このチームはなぜ勝てるのか」という問いに、批評的な視点で答えてください。` +
        `強さの本質と、それが崩れるシナリオを両方示してください。`,
    })
  }

  const westFirst = west[0]
  if (westFirst) {
    themes.push({
      id: 'west-leader',
      title: `${westFirst.teamCity} ${westFirst.teamName}西地区首位の死角`,
      prompt:
        `${date}時点、${westFirst.teamCity} ${westFirst.teamName}が西地区首位（${westFirst.wins}勝${westFirst.losses}敗・勝率${(westFirst.winPct * 100).toFixed(1)}%）に立っています。\n\n` +
        `「このチームは優勝できるか」という問いに、楽観論と悲観論の両方を展開してください。` +
        `コラムニストとして最後に断言すること。`,
    })
  }

  const eastBubble = east.slice(6, 10)
  if (eastBubble.length >= 2) {
    const names = eastBubble.map((t) => `${t.teamCity} ${t.teamName}`).join('・')
    themes.push({
      id: 'east-bubble',
      title: `プレーイン4チームの生存戦略──誰が笑い、誰が泣くのか`,
      prompt:
        `${date}時点、東地区のプレーイン争いは${names}の間で激化しています。\n\n` +
        `この4チームの「それぞれの物語」を書いてください。` +
        `単なる順位比較ではなく、各チームが抱えるドラマと、最後に生き残るチームを予測してください。`,
    })
  }

  return themes.slice(0, ARTICLE_COUNT)
}

// ─── テーマ選定（3本） ────────────────────────────────────────────────

export async function selectThemes(
  data: NBALatestData,
  standings: StandingsData | null,
  _playerStats: PlayerGameStat[],
  recentArticles: RecentArticle[],
): Promise<ArticleTheme[]> {
  const themes: ArticleTheme[] = []
  const { date, games } = data

  // タンキング・低勝率チームの事前サマリーログ
  const tankCount = countKeywordArticles(['タンキング', 'tank', 'tanking'], recentArticles, 30)
  const lowTeams = getLowWinPctTeamNames(standings, LOW_WIN_PCT_THRESHOLD)
  const lowTeamCount = lowTeams.length > 0
    ? countKeywordArticles(lowTeams, recentArticles, 7)
    : 0
  if (tankCount > 0) {
    console.log(`  📊 タンキング記事: 直近30日 ${tankCount}件（上限: 月2件）`)
  }
  if (lowTeamCount > 0) {
    console.log(`  📊 下位チーム記事: 直近7日 ${lowTeamCount}件（上限: 週1件）`)
  }

  // テーマ1: ドラマ型
  console.log('\n[テーマ1: ドラマ型 選定中]')
  const dramaTheme = buildDramaTheme(games, date, recentArticles)
  if (dramaTheme) {
    themes.push(dramaTheme)
    console.log(`  選択: 🎭 ${dramaTheme.title}`)
  }

  // テーマ2: 論争型
  console.log('\n[テーマ2: 論争型 選定中]')
  const debateTheme = buildDebateTheme(data, standings, recentArticles, date)
  if (debateTheme) {
    themes.push(debateTheme)
    console.log(`  選択: 💬 ${debateTheme.title}`)
  }

  // テーマ3: ローテーション型（曜日別）
  console.log('\n[テーマ3: ローテーション型 選定中]')
  const { theme: rotationTheme, logs: rotationLogs } = buildRotationTheme(
    data,
    standings,
    recentArticles,
    date,
  )
  rotationLogs.forEach((log) => console.log(`  ${log}`))
  themes.push(rotationTheme)
  console.log(`  選択: 🏛️ ${rotationTheme.title}`)

  // フォールバック: standings テーマで補完
  if (themes.length < ARTICLE_COUNT && standings) {
    console.log('\n  ℹ️  テーマ不足 → standings.json からテーマを補完します')
    const fills = standingsThemes(standings, date)
    for (const t of fills) {
      if (themes.length >= ARTICLE_COUNT) break
      if (!themes.some((e) => e.id === t.id)) themes.push(t)
    }
  }

  // 汎用フォールバック
  const season = standings?.season ?? currentSeasonLabel()
  const fallbacks: ArticleTheme[] = [
    {
      id: 'mvp-race',
      title: `${season} MVP候補5人に問う──あなたは誰を選ぶか`,
      prompt:
        `${season}シーズンのNBA MVPレース上位候補を挙げ、` +
        'それぞれの「MVP論拠」と「反論」を示してください。' +
        '最後に1人に絞り、その理由をコラムニストとして断言すること。',
    },
    {
      id: 'three-point-revolution',
      title: '3ポイント革命は終わるのか──シュート距離の果て',
      prompt:
        'NBAの3ポイント革命が始まってから10年以上が経った。' +
        'この戦術はどこまで進化し、どこに限界があるのかを、歴史的文脈とデータで論じてください。' +
        '「やりすぎ」のラインはどこか、コラムニストとして答えを出すこと。',
    },
  ]
  for (const fb of fallbacks) {
    if (themes.length >= ARTICLE_COUNT) break
    themes.push(fb)
  }

  return themes.slice(0, ARTICLE_COUNT)
}

// ─── 記事生成 ────────────────────────────────────────────────────────

async function generateArticle(
  client: Anthropic,
  theme: ArticleTheme,
  index: number,
  total: number,
): Promise<string | null> {
  console.log(`\n[${index + 1}/${total}] ${theme.title}`)
  process.stdout.write('  生成中')

  try {
    let content = ''

    const dataInstruction = theme.hasRealData
      ? `\n\n${REAL_DATA_INSTRUCTION}\n\n---\n\n`
      : '\n\n---\n\n'

    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: EFFORT },
      messages: [
        {
          role: 'user',
          content: `${ARTICLE_RULES}${dataInstruction}${theme.prompt}`,
        },
      ],
    })

    for await (const chunk of stream) {
      if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
        content += chunk.delta.text
        process.stdout.write('.')
      }
    }
    console.log(' 完了')

    const final = await stream.finalMessage()
    recordUsage(MODEL, final.usage)
    if (final.stop_reason === 'refusal') {
      console.warn('  ⚠️  モデルが生成を断りました。スキップします。')
      return null
    }
    if (final.stop_reason === 'max_tokens') {
      console.warn('  ⚠️  出力上限に達し記事が途中で切れました。スキップします。')
      return null
    }

    // 「**slug:**」や「slug: `xxx`」のような軽い書式の揺れは許容する
    const slugMatch = content.match(/^\s*\**slug\**:\s*\**[`"']?([a-z0-9][a-z0-9-]*)/m)
    if (!slugMatch) {
      // 原因を後で確認できるよう、生の出力を残しておく（自動公開の対象外）
      const reviewDir = path.join(DRAFT_DIR, 'needs-review')
      if (!fs.existsSync(reviewDir)) fs.mkdirSync(reviewDir, { recursive: true })
      const rawPath = path.join(reviewDir, `no-slug-${Date.now()}.md`)
      fs.writeFileSync(rawPath, content, 'utf-8')
      console.warn(`  ⚠️  slugが見つかりません。スキップします（出力: articles-draft/needs-review/${path.basename(rawPath)}）`)
      console.warn(`     先頭: ${content.slice(0, 120).replace(/\n/g, '⏎')}`)
      return null
    }

    const slug = slugMatch[1].trim()
    let filepath = path.join(DRAFT_DIR, `${slug}.md`)
    if (fs.existsSync(filepath)) {
      filepath = path.join(DRAFT_DIR, `${slug}-${Date.now()}.md`)
    }

    content = await proofreadArticle(client, content, slug, theme)

    fs.writeFileSync(filepath, content, 'utf-8')
    console.log(`  ✅ 保存: articles-draft/${path.basename(filepath)}`)
    return filepath
  } catch (err) {
    console.error(`  ❌ 生成失敗: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

// ─── 校正 ────────────────────────────────────────────────────────────

const PROOFREAD_RULES = `
あなたはスポーツ誌のベテラン校正者・編集者だ。
渡されたNBA記事の原稿を校正し、校正後の原稿全文だけを出力せよ。前置きや説明は書かないこと。

【1. 事実の確認】
- 下の「執筆時の指示と元データ」と照らし合わせ、勝敗・スコア・得点・チーム名・選手名の誤りを直す。
- 元データにない数字や発言を新しく書き足さない。根拠のない断定的な数字は、削るか表現を弱める。

【2. AIっぽさをなくす】
- 「〜ではない。〜だ。」の対比、短い体言止めの連発、修辞疑問の多用など、同じ型の繰り返しを減らす。
- 「数字は嘘をつかない」「物語はここから始まる」のような決まり文句や、大げさな煽りを削る。
- 段落ごとに同じ長さ・同じ構成が並ぶ機械的なリズムを崩し、人が書いたような自然な流れにする。
- 次の語は使わない: と言っても過言ではない、言うまでもなく、非常に、まさに、改めて、ご存知、いわば

【3. 日本語の校正】
- 誤字脱字、表記ゆれ（選手名・チーム名のカタカナ表記を記事内で統一）、不自然な言い回しを直す。
- 一文は50文字程度までを目安に、長すぎる文は分ける。

【4. 変えてはいけないこと】
- 出力フォーマット（---METADATA--- / ---BODY--- の区切りと各項目）はそのまま保つ。
- slug は一文字も変えない。category も変えない。
- 記事の主張・構成・見出しの数は大きく変えない。本文は2,000〜3,000文字を保つ。
- title は30〜40文字、excerpt は100〜150文字、tags は5〜7個を保つ。
`.trim()

/** 校正後の原稿が壊れていないか確かめる。問題があれば理由を返す */
function validateProofread(revised: string, slug: string): string | null {
  const meta = revised.match(/---METADATA---\r?\n([\s\S]*?)\r?\n---METADATA---/)
  const body = revised.match(/---BODY---\r?\n([\s\S]*?)\r?\n---BODY---/)
  if (!meta || !body) return 'METADATA/BODY の区切りが崩れている'
  const slugMatch = meta[1].match(/^\s*\**slug\**:\s*\**[`"']?([a-z0-9][a-z0-9-]*)/m)
  if (!slugMatch || slugMatch[1] !== slug) return 'slug が変わっている'
  if (body[1].trim().length < 1800) return `本文が短すぎる（${body[1].trim().length}文字）`
  return null
}

/**
 * Opus で校正する。失敗した場合や原稿が壊れた場合は、元の原稿をそのまま返す
 * （校正の失敗で記事の生成・公開まで止めないため）
 */
async function proofreadArticle(
  client: Anthropic,
  draft: string,
  slug: string,
  theme: ArticleTheme,
): Promise<string> {
  process.stdout.write('  校正中（Opus）')
  // X投稿文はサイトに載らないため校正対象から外し、出力トークン（費用）を抑える
  const xpostBlock = draft.match(/---XPOST---[\s\S]*?---XPOST---/)?.[0] ?? ''
  const article = xpostBlock ? draft.replace(xpostBlock, '').trim() : draft
  try {
    const stream = client.messages.stream({
      model: PROOFREAD_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: EFFORT },
      system: PROOFREAD_RULES,
      messages: [
        {
          role: 'user',
          content:
            `【執筆時の指示と元データ】\n${theme.prompt}\n\n` +
            `【原稿】\n${article}`,
        },
      ],
    })
    stream.on('text', () => process.stdout.write('.'))
    const final = await stream.finalMessage()
    recordUsage(PROOFREAD_MODEL, final.usage)
    console.log(' 完了')

    if (final.stop_reason !== 'end_turn') {
      console.warn(`  ⚠️  校正が完了しませんでした（${final.stop_reason}）。校正前の原稿を使います。`)
      return draft
    }
    const revised = final.content
      .map((b) => (b.type === 'text' ? b.text : ''))
      .join('')
      .trim()
    const problem = validateProofread(revised, slug)
    if (problem) {
      console.warn(`  ⚠️  校正結果を採用しません（${problem}）。校正前の原稿を使います。`)
      return draft
    }
    return revised + (xpostBlock ? `\n${xpostBlock}` : '') + '\n'
  } catch (err) {
    console.log('')
    console.warn(`  ⚠️  校正に失敗しました（${err instanceof Error ? err.message : String(err)}）。校正前の原稿を使います。`)
    return draft
  }
}

// ─── Main ────────────────────────────────────────────────────────────

export async function run() {
  console.log('━'.repeat(50))
  console.log('  記事自動生成')
  console.log('━'.repeat(50))

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY が設定されていません')

  const client = new Anthropic({ apiKey })

  // nba-latest.json 読み込み
  const dataPath = path.join(DATA_DIR, 'nba-latest.json')
  let nbaData: NBALatestData

  if (fs.existsSync(dataPath)) {
    nbaData = JSON.parse(fs.readFileSync(dataPath, 'utf-8')) as NBALatestData
    console.log(`\nデータ読み込み: ${nbaData.date}（${nbaData.gamesCount}試合 / ソース: ${nbaData.dataSource}）`)
  } else {
    console.warn('\n⚠️  data/nba-latest.json が見つかりません。フォールバックテーマを使用します。')
    nbaData = {
      date: new Date(Date.now() - 86400000).toISOString().split('T')[0],
      fetchedAt: new Date().toISOString(),
      gamesCount: 0,
      games: [],
      topScorers: [],
      dataSource: 'none',
    }
  }

  if (!fs.existsSync(DRAFT_DIR)) fs.mkdirSync(DRAFT_DIR, { recursive: true })

  // standings.json 読み込み
  const standings = loadStandings()
  if (standings) {
    console.log(`順位表読み込み: ${standings.season}（東${standings.east.length}・西${standings.west.length}チーム）`)
  }

  // player-stats.json 読み込み
  const playerStatsPath = path.join(DATA_DIR, 'player-stats.json')
  let playerStats: PlayerGameStat[] = []
  if (fs.existsSync(playerStatsPath)) {
    try {
      playerStats = JSON.parse(fs.readFileSync(playerStatsPath, 'utf-8')) as PlayerGameStat[]
      console.log(`選手スタッツ読み込み: ${playerStats.length}試合分`)
    } catch {
      console.warn('⚠️  player-stats.json の読み込み失敗')
    }
  }

  // 直近記事取得（重複チェック用、14日間）
  process.stdout.write('直近記事チェック中（Supabase, 14日間）...')
  const recentArticles = await fetchRecentArticles()
  console.log(` ${recentArticles.length}件`)

  // テーマ選定
  const themes = await selectThemes(nbaData, standings, playerStats, recentArticles)
  console.log(`\nテーマ選定: ${themes.length}本`)
  themes.forEach((t, i) => {
    const typeLabel = t.id === 'drama' ? '🎭 ドラマ' : t.id.startsWith('debate') ? '💬 論争' : '🏛️ ローテーション'
    console.log(`  [${i + 1}] ${typeLabel}: ${t.title}${t.hasRealData ? ' 📊' : ''}`)
  })

  // 記事生成（順次実行・レート制限対策）
  let succeeded = 0
  for (let i = 0; i < themes.length; i++) {
    const result = await generateArticle(client, themes[i], i, themes.length)
    if (result) succeeded++
    if (i < themes.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, 2000))
    }
  }

  console.log('\n' + '━'.repeat(50))
  console.log(`  生成完了: ${succeeded}/${themes.length} 本`)
  logUsageSummary()
  console.log('━'.repeat(50) + '\n')

  // 1本も生成できない場合は失敗として扱い、GitHub Actions で気づけるようにする
  // （モデル提供終了などで全件失敗しても「成功」扱いになっていたため）
  if (themes.length > 0 && succeeded === 0) {
    throw new Error(`記事を1本も生成できませんでした（0/${themes.length}本）`)
  }
  return { generated: succeeded, total: themes.length }
}

const isMain = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false

if (isMain) {
  run().catch((err) => {
    console.error('❌', err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
