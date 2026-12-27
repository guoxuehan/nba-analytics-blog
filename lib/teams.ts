import { getRecentTaggedPosts as getCachedTaggedPosts } from '@/lib/post-queries'
import type { Post } from '@/lib/posts'

// ─── NBA 30チーム ─────────────────────────────────────────────

export type Conference = 'East' | 'West'

export type Team = {
  /** URL に使う識別子（小文字の略称） */
  slug: string
  abbr: string
  /** ESPN の順位表で使われている略称（NBA 公式と異なるものがある） */
  espnAbbr: string
  en: string
  /** 記事タグで使う日本語の正式名（例: マイアミ・ヒート） */
  ja: string
  /** 記事タイトルでよく使う短い呼び名（例: ヒート） */
  short: string
  conference: Conference
  division: string
  /** 表記ゆれのタグ（例: LAクリッパーズ） */
  aliases?: string[]
}

const t = (
  abbr: string,
  en: string,
  ja: string,
  short: string,
  conference: Conference,
  division: string,
  espnAbbr = abbr,
): Team => ({ slug: abbr.toLowerCase(), abbr, espnAbbr, en, ja, short, conference, division })

export const TEAMS: Team[] = [
  // イースタン・カンファレンス
  t('BOS', 'Boston Celtics', 'ボストン・セルティックス', 'セルティックス', 'East', 'アトランティック'),
  t('BKN', 'Brooklyn Nets', 'ブルックリン・ネッツ', 'ネッツ', 'East', 'アトランティック'),
  t('NYK', 'New York Knicks', 'ニューヨーク・ニックス', 'ニックス', 'East', 'アトランティック', 'NY'),
  t('PHI', 'Philadelphia 76ers', 'フィラデルフィア・76ers', '76ers', 'East', 'アトランティック'),
  t('TOR', 'Toronto Raptors', 'トロント・ラプターズ', 'ラプターズ', 'East', 'アトランティック'),
  t('CHI', 'Chicago Bulls', 'シカゴ・ブルズ', 'ブルズ', 'East', 'セントラル'),
  t('CLE', 'Cleveland Cavaliers', 'クリーブランド・キャバリアーズ', 'キャバリアーズ', 'East', 'セントラル'),
  t('DET', 'Detroit Pistons', 'デトロイト・ピストンズ', 'ピストンズ', 'East', 'セントラル'),
  t('IND', 'Indiana Pacers', 'インディアナ・ペイサーズ', 'ペイサーズ', 'East', 'セントラル'),
  t('MIL', 'Milwaukee Bucks', 'ミルウォーキー・バックス', 'バックス', 'East', 'セントラル'),
  t('ATL', 'Atlanta Hawks', 'アトランタ・ホークス', 'ホークス', 'East', 'サウスイースト'),
  t('CHA', 'Charlotte Hornets', 'シャーロット・ホーネッツ', 'ホーネッツ', 'East', 'サウスイースト'),
  t('MIA', 'Miami Heat', 'マイアミ・ヒート', 'ヒート', 'East', 'サウスイースト'),
  t('ORL', 'Orlando Magic', 'オーランド・マジック', 'マジック', 'East', 'サウスイースト'),
  t('WAS', 'Washington Wizards', 'ワシントン・ウィザーズ', 'ウィザーズ', 'East', 'サウスイースト', 'WSH'),
  // ウエスタン・カンファレンス
  t('DEN', 'Denver Nuggets', 'デンバー・ナゲッツ', 'ナゲッツ', 'West', 'ノースウエスト'),
  t('MIN', 'Minnesota Timberwolves', 'ミネソタ・ティンバーウルブズ', 'ティンバーウルブズ', 'West', 'ノースウエスト'),
  t('OKC', 'Oklahoma City Thunder', 'オクラホマシティ・サンダー', 'サンダー', 'West', 'ノースウエスト'),
  t('POR', 'Portland Trail Blazers', 'ポートランド・トレイルブレイザーズ', 'ブレイザーズ', 'West', 'ノースウエスト'),
  t('UTA', 'Utah Jazz', 'ユタ・ジャズ', 'ジャズ', 'West', 'ノースウエスト', 'UTAH'),
  t('GSW', 'Golden State Warriors', 'ゴールデンステート・ウォリアーズ', 'ウォリアーズ', 'West', 'パシフィック', 'GS'),
  t('LAC', 'LA Clippers', 'ロサンゼルス・クリッパーズ', 'クリッパーズ', 'West', 'パシフィック'),
  t('LAL', 'Los Angeles Lakers', 'ロサンゼルス・レイカーズ', 'レイカーズ', 'West', 'パシフィック'),
  t('PHX', 'Phoenix Suns', 'フェニックス・サンズ', 'サンズ', 'West', 'パシフィック'),
  t('SAC', 'Sacramento Kings', 'サクラメント・キングス', 'キングス', 'West', 'パシフィック'),
  t('DAL', 'Dallas Mavericks', 'ダラス・マーベリックス', 'マーベリックス', 'West', 'サウスウエスト'),
  t('HOU', 'Houston Rockets', 'ヒューストン・ロケッツ', 'ロケッツ', 'West', 'サウスウエスト'),
  t('MEM', 'Memphis Grizzlies', 'メンフィス・グリズリーズ', 'グリズリーズ', 'West', 'サウスウエスト'),
  t('NOP', 'New Orleans Pelicans', 'ニューオーリンズ・ペリカンズ', 'ペリカンズ', 'West', 'サウスウエスト', 'NO'),
  t('SAS', 'San Antonio Spurs', 'サンアントニオ・スパーズ', 'スパーズ', 'West', 'サウスウエスト', 'SA'),
]

// 記事タグで実際に使われている表記ゆれ
const ALIASES: Record<string, string[]> = {
  LAC: ['LAクリッパーズ'],
  GSW: ['ゴールデンステイト・ウォリアーズ'],
  PHI: ['フィラデルフィア・セブンティシクサーズ', 'セブンティシクサーズ'],
  POR: ['トレイルブレイザーズ'],
}
for (const team of TEAMS) team.aliases = ALIASES[team.abbr]

/** タグがチーム名（表記ゆれを含む）なら、そのチームを返す */
export function findTeamByTag(tag: string): Team | undefined {
  return TEAMS.find((team) => team.ja === tag || team.aliases?.includes(tag))
}

export function getTeam(slug: string): Team | undefined {
  return TEAMS.find((team) => team.slug === slug)
}

// ─── 順位表（ESPN の公開データ）──────────────────────────────

export type Standing = {
  teamSlug: string
  conference: Conference
  seed: number
  wins: number
  losses: number
  winPct: number
  gamesBehind: string
  /** 連勝・連敗（例: W3, L9）。取れなければ undefined */
  streak?: string
  /** 直近10試合（例: 7-3） */
  lastTen?: string
  /** ホーム・アウェイの成績（例: 12-3） */
  home?: string
  road?: string
  /** 1試合平均の得点・失点 */
  pointsFor?: number
  pointsAgainst?: number
}

type ESPNEntry = {
  team: { abbreviation: string }
  stats: { name: string; type?: string; value?: number; displayValue?: string; summary?: string }[]
}
type ESPNStandings = { children?: { name: string; standings: { entries: ESPNEntry[] } }[] }

/**
 * 現在の順位表を取る。1時間キャッシュし、取得できなければ空配列を返す（ページの表示は止めない）
 */
export async function getStandings(): Promise<Standing[]> {
  try {
    const res = await fetch('https://site.api.espn.com/apis/v2/sports/basketball/nba/standings', {
      next: { revalidate: 3600 },
    })
    if (!res.ok) return []
    const data = (await res.json()) as ESPNStandings
    const standings: Standing[] = []
    for (const conf of data.children ?? []) {
      const conference: Conference = conf.name.toLowerCase().includes('eastern') ? 'East' : 'West'
      for (const entry of conf.standings.entries) {
        const team = TEAMS.find((tm) => tm.espnAbbr === entry.team.abbreviation)
        if (!team) continue
        const stat = (name: string) => entry.stats.find((s) => s.name === name)
        // 「直近10試合」「ホーム」などの成績は type で探す（name は表示用で変わりうる）
        const record = (type: string) => {
          const s = entry.stats.find((x) => x.type === type)
          return s?.summary || s?.displayValue || undefined
        }
        standings.push({
          teamSlug: team.slug,
          conference,
          seed: stat('playoffSeed')?.value ?? 0,
          wins: stat('wins')?.value ?? 0,
          losses: stat('losses')?.value ?? 0,
          winPct: stat('winPercent')?.value ?? 0,
          gamesBehind: stat('gamesBehind')?.displayValue ?? '-',
          streak: stat('streak')?.displayValue || undefined,
          lastTen: record('lasttengames'),
          home: record('home'),
          road: record('road'),
          pointsFor: stat('avgPointsFor')?.value,
          pointsAgainst: stat('avgPointsAgainst')?.value,
        })
      }
    }
    return standings.sort((a, b) => a.seed - b.seed)
  } catch {
    return []
  }
}

/** 「W3」「L9」を「3連勝」「9連敗」に。1試合だけ（W1, L1）は連勝・連敗と呼ばないので undefined */
export function streakLabel(streak?: string): string | undefined {
  const m = streak?.match(/^([WL])(\d+)$/)
  if (!m || Number(m[2]) < 2) return undefined
  return `${m[2]}${m[1] === 'W' ? '連勝' : '連敗'}`
}

/** a が b より何ゲーム後ろか（マイナスなら前）。（勝ち差＋負け差）÷2 */
export function gamesBetween(a: Standing, b: Standing): number {
  return (b.wins - a.wins + (a.losses - b.losses)) / 2
}

/**
 * プレーオフ争いでの位置を1文で。6位までが直通、7〜10位がプレイイン
 * 例: 「プレーオフ直通圏（6位以内）。7位とは2.5ゲーム差」
 */
export function playoffPosition(standing: Standing, standings: Standing[]): string | undefined {
  const conf = standings.filter((s) => s.conference === standing.conference).sort((a, b) => a.seed - b.seed)
  const at = (seed: number) => conf.find((s) => s.seed === seed)
  const gb = (n: number) => `${Math.abs(n).toFixed(1)}ゲーム差`
  const sixth = at(6)
  const seventh = at(7)
  const tenth = at(10)
  const eleventh = at(11)
  if (!sixth || !seventh || !tenth || !eleventh) return undefined
  if (standing.seed <= 6) return `プレーオフ直通圏（6位以内）。7位とは${gb(gamesBetween(seventh, standing))}`
  if (standing.seed <= 10) return `プレイイン圏（7〜10位）。直通圏の6位まで${gb(gamesBetween(standing, sixth))}、圏外の11位とは${gb(gamesBetween(eleventh, standing))}`
  return `プレイイン圏外。10位まで${gb(gamesBetween(standing, tenth))}`
}

// ─── チームの記事 ─────────────────────────────────────────────

/** タグにチームの正式名がある記事、またはタイトルにチームの呼び名がある記事 */
export function mentionsTeam(team: Team, post: { title: string; tags?: string[] | null }): boolean {
  const names = [team.ja, ...(team.aliases ?? [])]
  return (
    (post.tags ?? []).some((tag) => names.includes(tag)) ||
    post.title.includes(team.short) ||
    names.some((name) => post.title.includes(name))
  )
}

/**
 * 直近の公開記事から、チームに関する記事を新しい順に返す
 */
export async function getTeamPosts(team: Team, limit = 20): Promise<Post[]> {
  // 公開記事の一覧はキャッシュを使い回す（チームページごとにデータベースを読まない）
  return (await getCachedTaggedPosts(500)).filter((p) => mentionsTeam(team, p)).slice(0, limit)
}
