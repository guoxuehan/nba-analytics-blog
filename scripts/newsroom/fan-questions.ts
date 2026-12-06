/**
 * 🗣 ファンの議論メモ（週1回）: Reddit（r/nba）や日本の掲示板・まとめ・Yahoo!知恵袋で、いまファンの意見が割れている「問い」を拾う
 *
 * - 拾うのは「問い」だけ。投稿の主張・数字・文面・ユーザー名は使わない（デマや憶測が多く、転載にもなるため）
 * - うちのデータ（全試合の試合経過、順位表、前夜のボックススコア）で答えが出せる問いに絞る
 * - 人物批判・ゴシップ・ケガの憶測・移籍のうわさは拾わない
 * - 自動取得（スクレイピング）はしない。Web 検索で、公開されている議論の様子を見るだけ
 *
 * 結果は content/fan-questions.json に保存し、記者が企画の「問い」の候補として使う（答えは取材データの行だけで出す）
 * 使い方: npx tsx scripts/newsroom/fan-questions.ts   （DRY_RUN=1 なら保存しない）
 */
import * as fs from 'fs'
import * as path from 'path'
import { MODEL, logUsageSummary } from '../auto-generate'
import { ARTICLES_DIR, LABELS, appendSummary, callJson, ghJson, readArticle, todayJST } from './_lib'

export const FAN_QUESTIONS_FILE = path.resolve('content', 'fan-questions.json')

export type FanQuestion = {
  question: string
  where: string
  source_url: string
  why_split: string
  how_to_answer: string
  answerable_now: boolean
}
export type FanQuestions = { collected: string; questions: FanQuestion[] }

const OUR_DATA = [
  '全試合の試合経過（1プレーずつ）を自分たちで集計したもの（2023-24〜今季のレギュラーシーズン、2025-26プレーオフ）:',
  '  - 得点が入った時刻（試合の48分の中のどこか）、勝者が最後にリードを奪った時刻',
  '  - 1分ごとの点差の推移と、第4Qの残り時間×点差ごとの逆転の割合',
  '  - シュートの距離・コート上の位置ごとの試投数と成功率（2P・3P・コーナー3など）',
  '  - 1回1回の攻撃（ポゼッション）の終わり方（2P成功・3P成功・FT・シュート失敗・ターンオーバー）と得点',
  '  - 終盤の3点差の場面（早く2点か3点か、わざとファウルするか）',
  '前夜の試合のボックススコア（選手の得点・リバウンドなど）と、今季の順位表',
].join('\n')

/** すでに記事にした問い（タイトル）。同じ問いは拾わない */
function coveredTitles(): string[] {
  if (!fs.existsSync(ARTICLES_DIR)) return []
  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => readArticle(path.join(ARTICLES_DIR, f))?.meta.title)
    .filter((t): t is string => !!t)
}

/** 進行中の企画（候補・採用済み）。同じ問いは拾わない。GitHub に届かないとき（手元で試すとき）は空 */
function openPitchTitles(): string[] {
  try {
    return [LABELS.pitch, LABELS.approved].flatMap((label) =>
      ghJson<{ title: string }[]>(['issue', 'list', '--state', 'open', '--label', label, '--json', 'title', '--limit', '50']).map((i) => i.title),
    )
  } catch {
    return []
  }
}

async function main() {
  console.log('🗣 ファンの議論メモ: Web 検索で、ファンの意見が割れている問いを探します')
  const result = await callJson<{ questions: FanQuestion[] }>({
    model: MODEL,
    webTools: true,
    effort: 'medium',
    maxTokens: 16000,
    system: [
      'あなたはスポーツ分析メディア「SPORTS ACADEMIA」（NBA の連載「COURT VISION」が中心。NFL は試験運用）の記者だ。今週、NBAファンの間で意見が割れている「問い」を、Web 検索で探して記録する。',
      '探す場所: Reddit の r/nba（英語）、日本の掲示板のまとめ・なんJ、Yahoo!知恵袋の NBA の質問、日本語のSNSで話題になっている議論。直近1〜2週間のものを優先する。',
      '守ること:',
      '- 拾うのは「問い」だけ。投稿にある主張・数字・事実は記録しない（デマや憶測が多い）。投稿の文面を写さず、ユーザー名も書かない。',
      '- 人物批判、ゴシップ、ケガの憶測、移籍・トレードのうわさ、審判への不満そのものは拾わない。',
      '- うちのデータで答えが出せる問いを選ぶ（下の「うちのデータ」）。データで答えられない問いは、answerable_now を false にして、何の集計があれば答えられるかを how_to_answer に書く。',
      '- 同じ問いを言い換えて複数入れない。すでに記事にした問い（下の一覧）と同じ問いは入れない。',
      '- うちのデータに合わせて問いを作らない。まずファンが実際に議論している問いを見つけ、そのうえで答えられるかを判断する（答えられない問いも、何の集計があれば答えられるかを書いて残してよい。全体の半分まで）。',
      '- Reddit のページは開けないことがあるので、検索結果（例: "r/nba" "debate"、"reddit nba hot take"、"unpopular opinion nba"）の見出しと抜粋で議論の様子をつかんでよい。',
      '- 日本語は、まず次の2つのサイトのトップページ（新着・人気のスレッドや記事の見出し）を開いて、ファンが議論している問いを探す。見出しで問いが分かればよく、開くスレッドや記事は数本までにする:',
      '  - バスケット掲示板 https://basketballbbs.com/ （日本のNBAファンの掲示板）',
      '  - NBAまとめ https://nbama.blog.fc2.com/ （掲示板の議論をまとめたブログ）',
      '- そのほか「NBA どっち 知恵袋」「NBA 議論 なんJ」「NBA 〇〇 意見 割れる」のように検索してもよい。日本のファンの疑問は、海外の議論より優先する。',
      '- ページを大量に読み込まない（検索結果と、必要なら数ページだけ）。',
    ].join('\n'),
    user: [
      `今日は ${todayJST()}（日本時間）。今週ファンの意見が割れている問いを、3〜6個選んでほしい。`,
      '',
      '## うちのデータ（答えはこの範囲で出す）',
      OUR_DATA,
      '',
      '## すでに記事にした問い・進行中の企画（同じ問いは入れない）',
      ...[...coveredTitles(), ...openPitchTitles()].map((t) => `- ${t}`),
      '',
      '## 各項目の書き方',
      '- question: 日本語の1文の問い（例:「3点差を追う残り30秒、早く2点を取るべきか、3点を狙うべきか」）',
      '- where: どこで議論されていたか（例:「Reddit r/nba」「なんJのまとめ」「Yahoo!知恵袋」）',
      '- source_url: 議論の様子が分かるページのURL（検索で実際に見たもの）',
      '- why_split: なぜ意見が割れているか（どんな2つの立場があるか）を1〜2文',
      '- how_to_answer: うちのデータのどの集計で、どう答えを出すか',
      '- answerable_now: いまのデータだけで答えが出せるなら true',
    ].join('\n'),
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['questions'],
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['question', 'where', 'source_url', 'why_split', 'how_to_answer', 'answerable_now'],
            properties: {
              question: { type: 'string' },
              where: { type: 'string' },
              source_url: { type: 'string' },
              why_split: { type: 'string' },
              how_to_answer: { type: 'string' },
              answerable_now: { type: 'boolean' },
            },
          },
        },
      },
    },
  })

  const questions = result.questions.filter((q) => q.question.trim() && /^https?:\/\//.test(q.source_url)).slice(0, 6)
  const out: FanQuestions = { collected: todayJST(), questions }
  for (const q of questions) console.log(`  - ${q.answerable_now ? '◎' : '△'} ${q.question}（${q.where}）\n      ${q.source_url}\n      答え方: ${q.how_to_answer}`)
  if (process.env.DRY_RUN !== '1') {
    fs.writeFileSync(FAN_QUESTIONS_FILE, JSON.stringify(out, null, 2) + '\n', 'utf-8')
    console.log(`💾 ${path.relative(process.cwd(), FAN_QUESTIONS_FILE)} に ${questions.length} 件を保存しました`)
  }
  appendSummary(
    ['### 🗣 ファンの議論メモ', ...questions.map((q) => `- ${q.answerable_now ? '◎' : '△'} ${q.question}（[${q.where}](${q.source_url})）`)].join('\n'),
  )
  logUsageSummary()
}

main().catch((err) => {
  console.error('❌ ファンの議論メモ:', err instanceof Error ? err.message : err)
  process.exit(1)
})
