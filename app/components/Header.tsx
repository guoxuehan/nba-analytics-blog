'use client'

import { useState, useEffect, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTheme } from 'next-themes'

const NAV_ITEMS = [
  { label: '最新記事', href: '/' },
  { label: 'NBA', href: '/nba' },
  { label: 'NFL', href: '/category/nfl' },
  { label: 'NBA 今季の数字', href: '/season' },
  { label: 'NBA チーム', href: '/teams' },
  { label: 'NBA 選手', href: '/players' },
]

// スマホの上部に出すリーグ切り替えタブ。
// 行き先は今ある一覧ページ（トップ・/nba・/category/nfl）なので、新しいURLは増えない
// （どれも index で自己 canonical 済み。タグページの noindex には触れない）
const LEAGUE_TABS = [
  { key: 'all', label: 'すべて', href: '/' },
  { key: 'nba', label: 'NBA', href: '/nba' },
  { key: 'nfl', label: 'NFL', href: '/category/nfl' },
] as const

type LeagueKey = (typeof LEAGUE_TABS)[number]['key']

const NBA_PATH_PREFIXES = [
  '/nba',
  '/season',
  '/teams',
  '/players',
  '/category/player_analysis',
  '/category/team_analysis',
  '/category/tactics',
  '/category/data',
]

/** いまのページがどのタブに当たるか（記事ページなどは該当なし） */
function activeLeague(pathname: string): LeagueKey | null {
  if (pathname === '/') return 'all'
  if (pathname === '/category/nfl' || pathname.startsWith('/category/nfl/')) return 'nfl'
  if (NBA_PATH_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return 'nba'
  return null
}

function LeagueTabs() {
  const pathname = usePathname() ?? '/'
  if (pathname.startsWith('/admin')) return null
  const active = activeLeague(pathname)

  return (
    <nav className="md:hidden border-t border-border" aria-label="リーグの切り替え">
      <ul className="container-content grid grid-cols-3">
        {LEAGUE_TABS.map((tab) => {
          const isActive = tab.key === active
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex min-h-11 items-center justify-center py-2.5 text-[13px] font-bold uppercase tracking-wider transition-colors duration-150 ${
                  isActive ? 'text-accent' : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {tab.label}
                <span
                  className={`absolute bottom-0 left-3 right-3 h-[2px] bg-accent transition-transform duration-200 ease-out ${
                    isActive ? 'scale-x-100' : 'scale-x-0'
                  }`}
                  aria-hidden="true"
                />
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

// ─── アイコン（インライン SVG） ─────────────────────────────

function SunIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="5" />
      <line x1="12" y1="1" x2="12" y2="3" />
      <line x1="12" y1="21" x2="12" y2="23" />
      <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
      <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
      <line x1="1" y1="12" x2="3" y2="12" />
      <line x1="21" y1="12" x2="23" y2="12" />
      <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
      <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
    </svg>
  )
}

function MoonIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  )
}

// ─── ハンバーガー → × アニメーション ─────────────────────────

function HamburgerIcon({ open }: { open: boolean }) {
  return (
    <span className="flex flex-col items-center justify-center w-5 h-4 relative">
      <span
        className="absolute block w-5 h-[2px] bg-current transition-[transform,opacity] duration-250 ease-in-out"
        style={{
          transform: open ? 'rotate(45deg) translateY(0)' : 'translateY(-5px)',
        }}
      />
      <span
        className="absolute block w-5 h-[2px] bg-current transition-[transform,opacity] duration-250 ease-in-out"
        style={{
          opacity: open ? 0 : 1,
          transform: open ? 'scaleX(0)' : 'scaleX(1)',
        }}
      />
      <span
        className="absolute block w-5 h-[2px] bg-current transition-[transform,opacity] duration-250 ease-in-out"
        style={{
          transform: open ? 'rotate(-45deg) translateY(0)' : 'translateY(5px)',
        }}
      />
    </span>
  )
}

// ─── ナビゲーションアイテム（ホバー下線アニメーション） ──────

function NavItem({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="group relative py-1 text-[13px] font-bold uppercase tracking-wider text-text-primary hover:text-accent transition-colors duration-150"
    >
      {label}
      <span
        className="absolute bottom-0 left-0 w-full h-[2px] bg-accent transition-transform duration-200 ease-out origin-left scale-x-0 group-hover:scale-x-100"
      />
    </Link>
  )
}

// ─── テーマトグル ─────────────────────────────────────────────

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  )

  if (!mounted) {
    return <span className="w-11 h-11 block" />
  }

  return (
    <button
      onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
      className="w-11 h-11 flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors duration-150 cursor-pointer"
      aria-label={resolvedTheme === 'dark' ? 'ライトモードに切り替え' : 'ダークモードに切り替え'}
    >
      {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  )
}

// ─── メインヘッダー ───────────────────────────────────────────

export function Header() {
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 8)
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  // メニュー開時はスクロールをロック。Esc キーでも閉じられるように
  useEffect(() => {
    document.body.style.overflow = menuOpen ? 'hidden' : ''
    if (!menuOpen) return () => { document.body.style.overflow = '' }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  return (
    <header
      className="sticky top-0 z-50 bg-bg border-b border-border transition-shadow duration-200"
      style={{ boxShadow: scrolled ? '0 1px 0 0 var(--border), 0 4px 12px 0 rgba(0,0,0,0.06)' : 'none' }}
    >
      {/* アクセントバー（上部3px） */}
      <div className="h-[3px] bg-accent w-full" />

      {/* ヘッダー本体 */}
      {/* 高さはスクロールしても変えない（縮めると本文が上下に動き、レイアウトのずれ＝CLS になる） */}
      <div className="container-content flex items-center justify-between py-1.5 md:py-2.5">
        {/* ロゴ */}
        <Link
          href="/"
          className="font-heading text-xl font-bold uppercase text-text-primary hover:text-accent transition-colors duration-150 shrink-0"
          style={{ fontFamily: 'var(--font-logo)', letterSpacing: '0.1em' }}
        >
          SPORTS ACADEMIA
        </Link>

        {/* デスクトップナビゲーション */}
        <nav className="hidden md:flex items-center gap-7" aria-label="メインナビゲーション">
          {NAV_ITEMS.map((item) => (
            <NavItem key={item.href} href={item.href} label={item.label} />
          ))}
        </nav>

        {/* アクション群 */}
        <div className="flex items-center">
          <ThemeToggle />

          {/* ハンバーガーボタン（モバイルのみ） */}
          <button
            className="md:hidden w-11 h-11 -mr-2.5 flex items-center justify-center text-text-primary cursor-pointer"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label={menuOpen ? 'メニューを閉じる' : 'メニューを開く'}
          >
            <HamburgerIcon open={menuOpen} />
          </button>
        </div>
      </div>

      {/* リーグ切り替えタブ（モバイルのみ・ヘッダーと一緒に上部に固定） */}
      <LeagueTabs />

      {/* モバイルメニュー（スライドダウン） */}
      {/* 閉じているときは inert にして、見えないリンクに Tab で入らないようにする */}
      <div
        id="mobile-menu"
        className="md:hidden overflow-hidden bg-bg border-b border-border transition-[max-height,opacity] duration-300 ease-in-out"
        style={{
          maxHeight: menuOpen ? '320px' : '0px',
          opacity: menuOpen ? 1 : 0,
        }}
        inert={!menuOpen}
      >
        <nav className="container-content py-2 flex flex-col" aria-label="モバイルナビゲーション">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className="py-3 border-b border-border last:border-b-0 text-[13px] font-bold uppercase tracking-wider text-text-primary hover:text-accent transition-colors duration-150"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  )
}
