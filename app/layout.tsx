import type { Metadata } from 'next'
import localFont from 'next/font/local'
import Script from 'next/script'
import { Providers } from './providers'
import { Header } from './components/Header'
import { Footer } from './components/Footer'
import { PageTransition } from './components/PageTransition'
import { WebVitals } from './components/WebVitals'
// 見出し・本文は端末のフォント（ヒラギノ・Noto Sans JP・游ゴシックなど）で表示する。
// 以前の LINE Seed JP は、文字の範囲ごとの @font-face が 124 個（CSS 約100KB）あり、
// これが描画を止める CSS になって、読者の表示速度（LCP の「良好」54%）を下げていたため（2026-12 の月次点検 #510 の提案4）
import './globals.css'
import { SITE_URL } from '@/lib/constants'

// フォントはすべてリポジトリに同梱して読み込む。
// Google Fonts からビルド時に取得すると、CI で取得に失敗してビルドが落ちることがあったため
// （"next/font/google queries have exactly one entry"）

// 見出し: ESPN風コンデンスド書体（可変フォント、latin, 400〜700）
const oswald = localFont({
  src: './fonts/oswald-latin.woff2',
  weight: '400 700',
  variable: '--font-oswald',
  display: 'swap',
})


export const metadata: Metadata = {
  title: {
    template: '%s | SPORTS ACADEMIA',
    default: 'SPORTS ACADEMIA — NBA・NFLを仮説と数字で解く',
  },
  description: 'NBA・NFLを、仮説と数字で解くスポーツ分析メディア。選手分析、戦術、試合の決まり方をデータで読み解く',
  openGraph: {
    siteName: 'SPORTS ACADEMIA',
    title: 'SPORTS ACADEMIA — NBA・NFLを仮説と数字で解く',
    description: 'NBA・NFLを、仮説と数字で解くスポーツ分析メディア。選手分析、戦術、試合の決まり方をデータで読み解く',
    type: 'website',
    locale: 'ja_JP',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'SPORTS ACADEMIA — NBA・NFLを仮説と数字で解く',
    description: 'NBA・NFLを、仮説と数字で解くスポーツ分析メディア。選手分析、戦術、試合の決まり方をデータで読み解く',
  },
  // RSS リーダーやブラウザがフィードを見つけられるようにする
  alternates: {
    types: { 'application/rss+xml': `${SITE_URL}/feed.xml` },
  },
  // 検索結果・Google Discover で大きな画像（図のサムネイル）を表示してよい
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
  },
  verification: {
    google: '41G1SRV6dpQhDMJROIpMiBCojflXM9voDPxaB75Qock',
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html
      lang="ja"
      suppressHydrationWarning
      className={oswald.variable}
    >
      <body className="min-h-screen flex flex-col bg-bg text-text-primary font-body antialiased">
        {/* キーボードで操作する読者が、ヘッダーのリンクを飛ばして本文へ移れるように（Tab で最初に出る） */}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:bg-bg focus:px-4 focus:py-3 focus:text-sm focus:font-bold focus:text-text-primary focus:shadow"
        >
          本文へ移動
        </a>
        <Providers>
          <Header />
          <main id="main-content" tabIndex={-1} className="flex-1 focus:outline-none">
            <PageTransition>{children}</PageTransition>
          </main>
          <Footer />
        </Providers>
        {process.env.NEXT_PUBLIC_GA_ID && (
          <>
            <WebVitals />
            {/* 計測のスクリプト本体は、ページの読み込みが終わってから取りに行く（最初の画面の表示と回線を取り合わない）。
                下の gtag() は先に定義されるので、それまでのイベントは dataLayer にたまり、読み込み後に送られる */}
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GA_ID}`}
              strategy="lazyOnload"
            />
            <Script id="google-analytics" strategy="afterInteractive">
              {`
                // 運営者のブラウザは計測しない（/no-track で設定。管理画面を開いたブラウザも自動で外す）
                try {
                  if (location.pathname.indexOf('/admin') === 0) localStorage.setItem('cv_no_track', '1');
                  if (localStorage.getItem('cv_no_track') === '1') window['ga-disable-${process.env.NEXT_PUBLIC_GA_ID}'] = true;
                } catch (e) {}
                window.dataLayer = window.dataLayer || [];
                function gtag(){dataLayer.push(arguments);}
                gtag('js', new Date());
                gtag('config', '${process.env.NEXT_PUBLIC_GA_ID}');
              `}
            </Script>
          </>
        )}
      </body>
    </html>
  )
}
