import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

// Web Crypto API（Edge Runtime 対応）でセッショントークンを計算
async function computeToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(password + 'cv-admin-salt-2026')
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** 本番のサイトのホスト（sports-academia.com）。vercel.app のアドレスで来た本番へのアクセスはここへ移す */
const PRIMARY_HOST = new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://sports-academia.com').host

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  // 本番の別アドレス（nba-analytics-blog.vercel.app など）で来たアクセスは、恒久的に本来のアドレスへ移す。
  // 同じページが2つのアドレスで見えると、Google が vercel.app のほうを正規ページに選んでしまうため（SEO点検 #206）。
  // プレビュー（VERCEL_ENV=preview）は移さない
  const host = request.headers.get('host') ?? ''
  if (process.env.VERCEL_ENV === 'production' && host.endsWith('.vercel.app') && host !== PRIMARY_HOST) {
    const url = new URL(request.nextUrl.pathname + request.nextUrl.search, `https://${PRIMARY_HOST}`)
    return NextResponse.redirect(url, 308)
  }

  if (!pathname.startsWith('/admin')) return NextResponse.next()

  const isLoginPage = pathname === '/admin/login'
  const session = request.cookies.get('admin_session')?.value
  const adminPassword = process.env.ADMIN_PASSWORD

  // ADMIN_PASSWORD 未設定時はログインページのみ許可
  if (!adminPassword) {
    if (isLoginPage) return NextResponse.next()
    return NextResponse.redirect(new URL('/admin/login', request.url))
  }

  const expectedToken = await computeToken(adminPassword)
  const isAuthenticated = session === expectedToken

  if (isLoginPage && isAuthenticated) {
    return NextResponse.redirect(new URL('/admin/articles', request.url))
  }
  if (!isLoginPage && !isAuthenticated) {
    return NextResponse.redirect(new URL('/admin/login', request.url))
  }

  return NextResponse.next()
}

export const config = {
  // 別アドレスからの移動のため、静的ファイル以外のすべてのパスで動かす（管理画面の認証もここで行う）
  matcher: ['/((?!_next/static|_next/image|favicon.ico|images/).*)'],
}
