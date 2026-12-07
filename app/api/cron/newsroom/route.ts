import type { NextRequest } from 'next/server'

/**
 * ⏰ 編集部の定時起動（Vercel Cron → GitHub Actions）
 *
 * いまの朝会の起動は Claude Code の定時タスク（毎日 16:41 JST、集計 → 朝会）が行っている。
 * これは予備の仕組み: vercel.json に crons を足し、Vercel に下の環境変数を入れると、Vercel Cron から起動できる。
 *
 * - 呼び出し元の確認: Vercel Cron は環境変数 CRON_SECRET を Authorization: Bearer で送る
 * - 起動に使うトークン: GITHUB_DISPATCH_TOKEN（このリポジトリの Actions: Read and write だけを許した fine-grained token）
 * - 朝会は scheduled=true で起動する。その日の朝会がすでに動いていれば、ワークフロー側（gate）が何もしない
 */
const JOBS: Record<string, { workflow: string; inputs?: Record<string, string> }> = {
  // 試合経過の集計（発見シートの元データ）。朝会の前に動かす
  viz: { workflow: 'viz-play-by-play.yml' },
  // 朝会（記者 → 編集長）
  meeting: { workflow: 'newsroom-daily.yml', inputs: { scheduled: 'true' } },
  // 試合速報（日本時間の昼前に1回起動すれば、その日の試合が終わるまで見続ける）
  flash: { workflow: 'newsroom-game-flash.yml', inputs: { dry_run: 'false' } },
}

const REPO = process.env.GITHUB_DISPATCH_REPO ?? 'guoxuehan/nba-analytics-blog'

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }
  const name = request.nextUrl.searchParams.get('job') ?? ''
  const job = JOBS[name]
  if (!job) return Response.json({ error: `unknown job: ${name}` }, { status: 400 })

  const token = process.env.GITHUB_DISPATCH_TOKEN
  if (!token) return Response.json({ error: 'GITHUB_DISPATCH_TOKEN is not set' }, { status: 500 })

  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${job.workflow}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'court-vision-cron',
    },
    body: JSON.stringify({ ref: 'master', ...(job.inputs ? { inputs: job.inputs } : {}) }),
    cache: 'no-store',
  })
  if (res.status !== 204) {
    const detail = (await res.text()).slice(0, 300)
    console.error(`cron ${name}: GitHub ${res.status} ${detail}`)
    return Response.json({ error: `GitHub returned ${res.status}`, detail }, { status: 502 })
  }
  console.log(`cron ${name}: ${job.workflow} を起動しました`)
  return Response.json({ ok: true, job: name, workflow: job.workflow })
}
