// Supabase Edge Function: db-write
//
// 公開キー（anon）では記事の書き換え・削除やお問い合わせの閲覧をできなくしたので、
// 書き込みと管理画面の読み取りはこの関数を通す。認証できた呼び出しだけを、サーバー側のキー（service role）で
// Supabase の REST（/rest/v1）とストレージ（/storage/v1）に中継する。
//
// 認証は2通り:
//   1. GitHub Actions: GitHub が発行する OIDC トークン（x-github-oidc）。
//      リポジトリ guoxuehan/nba-analytics-blog の master で動くワークフローだけ通す（permissions: id-token: write が要る）
//   2. Vercel（管理画面）: Vercel が関数に渡す OIDC トークン（x-vercel-oidc）。
//      チーム guoxuehans-projects のプロジェクト nba-analytics-blog の本番・プレビューだけ通す
//
// デプロイ: Supabase の MCP（deploy_edge_function, verify_jwt=false）。認証は関数の中で行う。
// 呼び出し側: lib/supabase-write.ts の createWriteClient()
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5.9.6'

const GITHUB_ISSUER = 'https://token.actions.githubusercontent.com'
const JWKS = createRemoteJWKSet(new URL(`${GITHUB_ISSUER}/.well-known/jwks`))
const AUDIENCE = 'sports-academia-db-write'
const REPOSITORY = 'guoxuehan/nba-analytics-blog'
const REPOSITORY_ID = '1187332480'
const ALLOWED_REF = 'refs/heads/master'
const VERCEL_ISSUER = 'https://oidc.vercel.com/guoxuehans-projects'
const VERCEL_JWKS = createRemoteJWKSet(new URL(`${VERCEL_ISSUER}/.well-known/jwks`))
const VERCEL_AUDIENCE = 'https://vercel.com/guoxuehans-projects'
const VERCEL_TEAM_ID = 'team_YSIFZpLNHPJof7zOiA5NUHRb'
const VERCEL_PROJECT_ID = 'prj_Wze2VaeNtz0bwuunIEzRWFEbM08a'
const VERCEL_ENVIRONMENTS = new Set(['production', 'preview'])

const SUPABASE_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''

const FORWARD_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'prefer',
  'range',
  'range-unit',
  'accept-profile',
  'content-profile',
  'x-upsert',
  'cache-control',
]
const DROP_RESPONSE_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie'])

async function caller(req: Request): Promise<string | null> {
  const oidc = req.headers.get('x-github-oidc')
  if (oidc) {
    try {
      const { payload } = await jwtVerify(oidc, JWKS, { issuer: GITHUB_ISSUER, audience: AUDIENCE })
      if (payload.repository !== REPOSITORY || String(payload.repository_id) !== REPOSITORY_ID) return null
      if (payload.ref !== ALLOWED_REF) return null
      return `github:${payload.workflow_ref ?? payload.workflow ?? ''}`
    } catch {
      return null
    }
  }
  const vercel = req.headers.get('x-vercel-oidc')
  if (vercel) {
    try {
      const { payload } = await jwtVerify(vercel, VERCEL_JWKS, { issuer: VERCEL_ISSUER, audience: VERCEL_AUDIENCE })
      if (payload.owner_id !== VERCEL_TEAM_ID || payload.project_id !== VERCEL_PROJECT_ID) return null
      if (!VERCEL_ENVIRONMENTS.has(String(payload.environment))) return null
      return `vercel:${payload.environment}`
    } catch {
      return null
    }
  }
  return null
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

Deno.serve(async (req) => {
  const url = new URL(req.url)
  const m = url.pathname.match(/^(?:\/functions\/v1)?\/db-write(\/.*)?$/)
  const rest = m?.[1] ?? ''
  if (!m) return json(404, { error: 'not found' })

  const who = await caller(req)
  if (!who) return json(401, { error: 'unauthorized' })

  // 認証の確認だけ（書き込みはしない）
  if (rest === '/whoami') return json(200, { ok: true, caller: who })

  if (!/^\/(rest|storage)\/v1\//.test(rest)) return json(404, { error: 'not found' })
  if (!SUPABASE_URL || !SERVICE_KEY) return json(500, { error: 'server key missing' })

  const headers = new Headers()
  for (const h of FORWARD_REQUEST_HEADERS) {
    const v = req.headers.get(h)
    if (v !== null) headers.set(h, v)
  }
  headers.set('apikey', SERVICE_KEY)
  headers.set('authorization', `Bearer ${SERVICE_KEY}`)

  const hasBody = !['GET', 'HEAD'].includes(req.method)
  const upstream = await fetch(`${SUPABASE_URL}${rest}${url.search}`, {
    method: req.method,
    headers,
    body: hasBody ? await req.arrayBuffer() : undefined,
  })

  const out = new Headers()
  upstream.headers.forEach((v, k) => {
    if (!DROP_RESPONSE_HEADERS.has(k.toLowerCase())) out.set(k, v)
  })
  const body = req.method === 'HEAD' ? null : await upstream.arrayBuffer()
  return new Response(body, { status: upstream.status, headers: out })
})
