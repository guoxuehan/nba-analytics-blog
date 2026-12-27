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

/**
 * /articles/<slug> の slug の前後に空白があれば、空白を除いたパスを返す。直す必要がなければ null
 */
function trimmedArticlePath(pathname: string): string | null {
  const prefix = '/articles/'
  if (!pathname.startsWith(prefix)) return null
  const raw = pathname.slice(prefix.length)
  let slug: string
  try {
    slug = decodeURIComponent(raw)
  } catch {
    return null
  }
  const trimmed = slug.trim()
  if (!trimmed || trimmed === slug || trimmed.includes('/')) return null
  return `${prefix}${encodeURIComponent(trimmed)}`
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

  // slug の前後に空白が入った記事 URL（例: /articles/%20lakers-doncic-trade-impact）は、空白を除いた URL へ恒久的に移す。
  // 以前 DB の slug に空白が混じっていた名残で、Google が 404 として覚えているため（Search Console の 404 検証、2026-12-21）
  const articleRedirect = trimmedArticlePath(pathname)
  if (articleRedirect) {
    const url = request.nextUrl.clone()
    url.pathname = articleRedirect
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
