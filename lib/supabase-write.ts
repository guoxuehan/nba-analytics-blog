import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * 書き込み（と管理画面の読み取り）用の Supabase クライアント
 *
 * 公開キー（anon）では記事の書き換え・削除、お問い合わせの閲覧、画像の差し替えができないようにしている。
 * このクライアントは REST（/rest/v1）とストレージ（/storage/v1）への呼び出しを、Supabase の
 * Edge Function「db-write」（supabase/functions/db-write）経由に切り替える。関数が認証してから、
 * サーバー側のキーで中継する。
 *
 * 認証:
 *   - GitHub Actions: GitHub の OIDC トークン。ワークフローに `permissions: id-token: write` が要る（master のみ）
 *   - Vercel（管理画面）: Vercel が関数に渡す OIDC トークン（プロジェクト nba-analytics-blog の本番・プレビューのみ）
 */
const AUDIENCE = 'sports-academia-db-write'

let oidc: { token: string; expiresAt: number } | null = null

async function githubOidcToken(): Promise<string> {
  if (oidc && oidc.expiresAt > Date.now() + 60_000) return oidc.token
  const requestUrl = process.env.ACTIONS_ID_TOKEN_REQUEST_URL!
  const requestToken = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN!
  const res = await fetch(`${requestUrl}&audience=${encodeURIComponent(AUDIENCE)}`, {
    headers: { Authorization: `bearer ${requestToken}` },
  })
  if (!res.ok) throw new Error(`GitHub の OIDC トークンを取得できません（${res.status}）`)
  const { value } = (await res.json()) as { value: string }
  const payload = JSON.parse(Buffer.from(value.split('.')[1], 'base64url').toString('utf8')) as { exp?: number }
  oidc = { token: value, expiresAt: (payload.exp ?? 0) * 1000 }
  return value
}

/**
 * Vercel の関数で、いま処理しているリクエストに Vercel が付けた OIDC トークン。
 * （@vercel/oidc の getVercelOidcTokenSync と同じ読み方。依存を増やさないためにここで読む）
 */
function vercelOidcToken(): string | undefined {
  const ctx = (globalThis as Record<symbol, { get?: () => { headers?: Record<string, string> } } | undefined>)[
    Symbol.for('@vercel/request-context')
  ]
  return ctx?.get?.()?.headers?.['x-vercel-oidc-token'] ?? process.env.VERCEL_OIDC_TOKEN
}

async function authHeader(): Promise<[string, string]> {
  if (process.env.ACTIONS_ID_TOKEN_REQUEST_URL && process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    return ['x-github-oidc', await githubOidcToken()]
  }
  const vercel = vercelOidcToken()
  if (vercel) return ['x-vercel-oidc', vercel]
  throw new Error(
    'Supabase に書き込む認証がありません（GitHub Actions なら permissions に id-token: write、Vercel なら OIDC トークン）',
  )
}

export function createWriteClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) throw new Error('Supabase環境変数が設定されていません')
  const base = url.replace(/\/$/, '')
  const proxy = `${base}/functions/v1/db-write`

  const writeFetch: typeof fetch = async (input, init) => {
    const target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!target.startsWith(`${base}/rest/v1/`) && !target.startsWith(`${base}/storage/v1/`)) return fetch(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    const [name, value] = await authHeader()
    headers.set(name, value)
    return fetch(proxy + target.slice(base.length), { ...init, headers })
  }

  return createClient(url, key, { global: { fetch: writeFetch }, auth: { persistSession: false, autoRefreshToken: false } })
}

/** 書き込みの認証が通るかだけを確かめる（何も書かない）。/api/health/db-write 用 */
export async function checkWriteAuth(): Promise<{ ok: boolean; status: number; caller?: string; error?: string }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '')
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return { ok: false, status: 0, error: 'Supabase環境変数が設定されていません' }
  try {
    const [name, value] = await authHeader()
    const res = await fetch(`${url}/functions/v1/db-write/whoami`, { headers: { [name]: value, apikey: key } })
    const body = (await res.json().catch(() => ({}))) as { caller?: string }
    return { ok: res.ok, status: res.status, caller: body.caller }
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) }
  }
}
