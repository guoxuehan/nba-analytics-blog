/**
 * 編集部エージェント共通ライブラリ
 * - GitHub 操作（gh CLI）
 * - 職務記述書（.claude/agents/*.md）の読み込み
 * - Claude API の構造化出力呼び出し
 * - 記事ファイル（content/articles/*.md）の読み書き
 */
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { execFileSync } from 'child_process'
import * as dotenv from 'dotenv'
import Anthropic from '@anthropic-ai/sdk'
import { recordUsage } from '../auto-generate'
import { parseDraft } from '../_parse-draft'
import type { DraftMeta } from '../_parse-draft'

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') })

export const ROOT = process.cwd()
export const ARTICLES_DIR = path.join(ROOT, 'content', 'articles')
export const NOTES_DIR = path.join(ROOT, 'content', 'notes')
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://sports-academia.com').replace(/\/$/, '')

/** 1日に採用・執筆する記事の上限 */
export const DAILY_ARTICLE_COUNT = Math.max(1, parseInt(process.env.DAILY_ARTICLE_COUNT ?? '3', 10))
/** 自動マージに必要な品質スコア */
export const QUALITY_THRESHOLD = parseInt(process.env.QUALITY_THRESHOLD ?? '70', 10)

// ─── ラベル（＝部署・ステータス）─────────────────────────────────────
export const LABELS = {
  pitch: '企画:候補',
  approved: '企画:採用',
  rejected: '企画:不採用',
  written: '企画:執筆済',
  manuscript: '入稿',
  reviewOk: '校閲:OK',
  reviewNg: '校閲:要修正',
  needsHuman: '要確認',
  hold: '保留',
  promo: 'マーケ:配信待ち',
  posted: 'マーケ:配信済',
  flash: 'マーケ:試合速報',
  seo: 'SEO',
} as const

const LABEL_DEFS: { name: string; color: string; description: string }[] = [
  { name: LABELS.pitch, color: 'fbca04', description: '記者・社長が出した企画候補（編集長の審査待ち）' },
  { name: LABELS.approved, color: '0e8a16', description: '編集長が採用した企画（ライターが執筆する）' },
  { name: LABELS.rejected, color: 'cfd3d7', description: '編集長が不採用にした企画' },
  { name: LABELS.written, color: '1d76db', description: '執筆済み（PRで入稿済み）' },
  { name: LABELS.manuscript, color: '5319e7', description: 'ライターが入稿した記事PR' },
  { name: LABELS.reviewOk, color: '0e8a16', description: '校閲デスクが公開OKと判定' },
  { name: LABELS.reviewNg, color: 'd93f0b', description: '校閲デスクが修正・確認が必要と判定' },
  { name: LABELS.needsHuman, color: 'b60205', description: '人間（社長）の判断が必要' },
  { name: LABELS.hold, color: '000000', description: 'このラベルがあるPRは自動マージしない' },
  { name: LABELS.promo, color: 'c5def5', description: 'マーケ担当が作った配信案（投稿待ち）' },
  { name: LABELS.posted, color: 'bfd4f2', description: 'Xに投稿済みの配信案' },
  { name: LABELS.flash, color: 'f9d0c4', description: '試合直後の速報投稿の記録（1日1件。投稿した試合と URL）' },
  { name: LABELS.seo, color: '006b75', description: 'SEO担当の改善（タイトル・説明文の改善、改稿、週次レポート）' },
]

// ─── GitHub（gh CLI）──────────────────────────────────────────────────
export function gh(args: string[], input?: string): string {
  return execFileSync('gh', args, {
    encoding: 'utf-8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'inherit'],
  }).trim()
}

export function ghJson<T>(args: string[]): T {
  return JSON.parse(gh(args)) as T
}

export function git(args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * 何度実行しても結果が同じ gh コマンド（ラベル作成など）を、一時的な失敗（GitHub API の 5xx など）なら間をおいて再試行する。
 * Issue の作成のように、失敗に見えても実は成功していることがある操作には使わない（二重に作られるため）。
 */
export function ghIdempotent(args: string[], attempts = 3): string {
  for (let i = 1; ; i++) {
    try {
      return gh(args)
    } catch (err) {
      if (i >= attempts) throw err
      const wait = 5000 * i
      console.warn(`⚠️  gh ${args.slice(0, 2).join(' ')} が失敗したため ${wait / 1000} 秒後に再試行します（${i}/${attempts - 1}）`)
      sleepSync(wait)
    }
  }
}

/** ラベルを作る（色・説明も揃える）。既にあるラベルの更新なので、失敗しても警告だけで本処理は続ける */
export function ensureLabel(name: string, color: string, description: string): void {
  try {
    ghIdempotent(['label', 'create', name, '--color', color, '--description', description, '--force'])
  } catch (err) {
    console.warn(`⚠️  ラベル「${name}」の作成・更新に失敗しました（続行します）:`, err instanceof Error ? err.message : err)
  }
}

export function ensureLabels(): void {
  for (const l of LABEL_DEFS) ensureLabel(l.name, l.color, l.description)
}

/** 長い本文はコマンドライン引数ではなく一時ファイルで渡す */
export function withBodyFile<T>(body: string, fn: (file: string) => T): T {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'newsroom-'))
  const file = path.join(dir, 'body.md')
  fs.writeFileSync(file, body, 'utf-8')
  try {
    return fn(file)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

export function createIssue(title: string, body: string, labels: string[]): number {
  const url = withBodyFile(body, (file) =>
    gh(['issue', 'create', '--title', title, '--body-file', file, ...labels.flatMap((l) => ['--label', l])]),
  )
  return parseInt(url.split('/').pop() ?? '0', 10)
}

/**
 * 同じ種類の古い Issue（タイトルが prefix で始まり、label が付いた開いたもの）を、新しい Issue #keep に置き換えて閉じる。
 * 週次レポートや月次の点検が開いたまま並ばないように。閉じた Issue の番号を返す
 */
export function closeOlderIssues(prefix: string, label: string, keep: number, comment: string): number[] {
  const old = ghJson<{ number: number; title: string }[]>([
    'issue', 'list', '--state', 'open', '--label', label, '--json', 'number,title', '--limit', '100',
  ]).filter((i) => i.title.startsWith(prefix) && i.number !== keep)
  for (const o of old) gh(['issue', 'close', String(o.number), '--comment', comment])
  return old.map((o) => o.number)
}

export function commentIssue(num: number, body: string): void {
  withBodyFile(body, (file) => gh(['issue', 'comment', String(num), '--body-file', file]))
}

export function commentPr(num: number, body: string): void {
  withBodyFile(body, (file) => gh(['pr', 'comment', String(num), '--body-file', file]))
}

export function dispatchWorkflow(workflow: string, inputs: Record<string, string> = {}): void {
  gh(['workflow', 'run', workflow, ...Object.entries(inputs).flatMap(([k, v]) => ['-f', `${k}=${v}`])])
}

/** GitHub Actions の出力・サマリー */
export function setOutput(name: string, value: string): void {
  const file = process.env.GITHUB_OUTPUT
  if (file) fs.appendFileSync(file, `${name}=${value}\n`)
}

export function appendSummary(markdown: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY
  if (file) fs.appendFileSync(file, markdown + '\n')
  else console.log(markdown)
}

// ─── 職務記述書 ──────────────────────────────────────────────────────
/** .claude/agents/<name>.md の本文（frontmatter を除く）をシステムプロンプトとして返す */
export function loadPersona(name: string): string {
  const raw = fs.readFileSync(path.join(ROOT, '.claude', 'agents', `${name}.md`), 'utf-8')
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
}

// ─── Claude（サブスク or API）────────────────────────────────────────
// CLAUDE_CODE_OAUTH_TOKEN があれば Claude Code（claude -p）経由でサブスクの枠を使う。
// なければ ANTHROPIC_API_KEY で API を呼ぶ（従量課金）。サブスクのトークンは API には直接使えない
// NEWSROOM_CLAUDE_BACKEND=cli|api で明示的に切り替えられる
export const USE_SUBSCRIPTION =
  process.env.NEWSROOM_CLAUDE_BACKEND === 'cli' ||
  (process.env.NEWSROOM_CLAUDE_BACKEND !== 'api' && !!process.env.CLAUDE_CODE_OAUTH_TOKEN)

let client: Anthropic | null = null
function getClient(): Anthropic {
  if (!client) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY も CLAUDE_CODE_OAUTH_TOKEN も設定されていません')
    client = new Anthropic()
  }
  return client
}

type Effort = 'low' | 'medium' | 'high'
type CallOpts = {
  model: string
  system: string
  user: string
  effort?: Effort
  maxTokens?: number
  /** Web 検索（と検索で見つけたページの読み込み）を使わせる。ファンの議論を探すときなど、外の情報が要るときだけ */
  webTools?: boolean
}

type CliResult = {
  is_error: boolean
  subtype: string
  result?: string
  structured_output?: unknown
  stop_reason?: string
  usage?: Anthropic.Usage
}

/** Claude Code を空のフォルダで動かす（リポジトリの CLAUDE.md や設定を読ませない）。ツールは使わせない（webTools のときだけ Web 検索） */
function runCli(opts: CallOpts, schema?: Record<string, unknown>): CliResult {
  const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'claude-'))
  try {
    const systemFile = path.join(dir, 'system.md')
    fs.writeFileSync(systemFile, opts.system, 'utf-8')
    const args = [
      '-p',
      '--model', opts.model,
      '--effort', opts.effort ?? 'medium',
      '--system-prompt-file', systemFile,
      ...(opts.webTools ? ['--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch,WebFetch'] : ['--tools', '']),
      '--setting-sources', '',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--max-turns', opts.webTools ? '40' : '5',
      '--output-format', 'json',
      ...(schema ? ['--json-schema', JSON.stringify(schema)] : []),
    ]
    // API キーが環境にあると Claude Code はそちらを優先するので、子プロセスには渡さない
    const { ANTHROPIC_API_KEY: _drop, ...env } = process.env
    const out = execFileSync('claude', args, {
      cwd: dir,
      input: opts.user,
      encoding: 'utf-8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 15 * 60 * 1000,
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(opts.maxTokens ?? 32000) },
    })
    const res = JSON.parse(out) as CliResult
    if (res.usage) recordUsage(opts.model, res.usage)
    if (res.is_error || res.subtype !== 'success') {
      throw new Error(`Claude Code が失敗しました（${res.subtype}）: ${(res.result ?? '').slice(0, 300)}`)
    }
    if (res.stop_reason === 'refusal') throw new Error('モデルが応答を断りました')
    if (res.stop_reason === 'max_tokens') throw new Error('出力上限に達しました')
    return res
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function runApi(opts: CallOpts, schema?: Record<string, unknown>): Promise<string> {
  const stream = getClient().messages.stream({
    model: opts.model,
    max_tokens: opts.maxTokens ?? 32000,
    system: opts.system,
    output_config: {
      effort: opts.effort ?? 'medium',
      ...(schema ? { format: { type: 'json_schema' as const, schema } } : {}),
    },
    messages: [{ role: 'user', content: opts.user }],
    ...(opts.webTools ? { tools: [{ type: 'web_search_20260209' as const, name: 'web_search' as const, max_uses: 15 }] } : {}),
  })
  const final = await stream.finalMessage()
  recordUsage(opts.model, final.usage)
  if (final.stop_reason === 'refusal') throw new Error('モデルが応答を断りました')
  if (final.stop_reason === 'max_tokens') throw new Error('出力上限に達しました')
  return final.content.map((b) => (b.type === 'text' ? b.text : '')).join('')
}

/** 自由文の出力を得る（ライターの原稿など） */
export async function callText(opts: CallOpts): Promise<string> {
  if (USE_SUBSCRIPTION) return runCli(opts).result ?? ''
  return runApi(opts)
}

/**
 * JSON スキーマに沿った出力を得る。スキーマは additionalProperties: false と required を明示すること
 */
export async function callJson<T>(opts: CallOpts & { schema: Record<string, unknown> }): Promise<T> {
  if (USE_SUBSCRIPTION) {
    const res = runCli(opts, opts.schema)
    if (res.structured_output !== undefined) return res.structured_output as T
    return JSON.parse(res.result ?? '') as T
  }
  return JSON.parse(await runApi(opts, opts.schema)) as T
}

// ─── 記事ファイル ────────────────────────────────────────────────────
export type ArticleFile = { meta: DraftMeta & { issue?: number; format?: 'hee' }; body: string }

const oneLine = (s: string) => s.replace(/\s*\r?\n\s*/g, ' ').trim()

export function serializeArticle({ meta, body }: ArticleFile): string {
  const lines = [
    '---',
    `title: ${oneLine(meta.title)}`,
    `slug: ${meta.slug}`,
    `category: ${meta.category}`,
    `tags: ${meta.tags.map(oneLine).join(', ')}`,
    `excerpt: ${oneLine(meta.excerpt)}`,
  ]
  if (meta.issue) lines.push(`issue: ${meta.issue}`)
  if (meta.format === 'hee') lines.push('format: hee') // 「へー！」記事（短い字数帯で採点する）
  lines.push('---', '', body.trim(), '')
  return lines.join('\n')
}

export function readArticle(filepath: string): ArticleFile | null {
  const raw = fs.readFileSync(filepath, 'utf-8')
  const parsed = parseDraft(raw)
  if (!parsed) return null
  const issue = raw.match(/^issue:\s*(\d+)/m)?.[1]
  const format = /^format:\s*hee\s*$/m.test(raw.split(/^---\s*$/m).slice(0, 2).join('')) ? ('hee' as const) : undefined
  return { meta: { ...parsed.meta, issue: issue ? parseInt(issue, 10) : undefined, format }, body: parsed.body }
}

const CATEGORY_JA: Record<string, string> = {
  player_analysis: '選手分析',
  team_analysis: 'チーム分析',
  tactics: '戦術',
  data: 'データ',
  nfl: 'NFL',
}

/**
 * 直近の掲載記事を、カテゴリ別の本数とカテゴリ付きの一覧にする（記者・編集長の重複・偏りチェック用）
 */
export function describeRecent(recent: { title: string; category?: string }[]): string[] {
  if (recent.length === 0) return ['（なし）']
  const counts = Object.entries(CATEGORY_JA)
    .map(([key, ja]) => `${ja} ${recent.filter((a) => a.category === key).length}本`)
    .join('、')
  return [
    `カテゴリ別: ${counts}（4カテゴリが偏らないようにする）`,
    ...recent.map((a) => `- [${CATEGORY_JA[a.category ?? ''] ?? '不明'}] ${a.title}`),
  ]
}

/**
 * リポジトリにある記事（校閲を通った公開記事）のタイトルすべて。
 * 編集長は「同じ問いの記事がすでにあれば不採用」と判断するので、記者にも同じ一覧を渡す
 * （2026-12: 記者が直近14日しか見ておらず、古い記事と同じ NBA 企画を出し続けて全部不採用になっていた）
 */
export function allPublishedTitles(): string[] {
  if (!fs.existsSync(ARTICLES_DIR)) return []
  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => readArticle(path.join(ARTICLES_DIR, f))?.meta.title)
    .filter((t): t is string => !!t)
    .sort()
}

export function todayJST(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().split('T')[0]
}
