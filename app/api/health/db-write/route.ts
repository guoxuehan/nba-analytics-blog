import { checkWriteAuth } from '@/lib/supabase-write'

// 管理画面の書き込み（Edge Function「db-write」）の認証が通るかを確かめる。データは返さない。
// 呼び出しのたびに Edge Function を動かさないよう、CDN に5分ためる
export async function GET() {
  const r = await checkWriteAuth()
  return Response.json(
    { ok: r.ok, status: r.status, caller: r.caller ?? null, error: r.ok ? null : (r.error ?? null) },
    { status: r.ok ? 200 : 503, headers: { 'Cache-Control': 'public, s-maxage=300' } },
  )
}
