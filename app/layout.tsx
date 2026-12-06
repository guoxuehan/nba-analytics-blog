import type { Metadata } from 'next'
import localFont from 'next/font/local'
import Script from 'next/script'
import { Providers } from './providers'
import { Header } from './components/Header'
import { Footer } from './components/Footer'
import { PageTransition } from './components/PageTransition'
import { WebVitals } from './components/WebVitals'
// 日本語と本文: LINE Seed JP（npm の @fontsource で同梱。日本語は文字の範囲ごとに分割され、使う分だけ読み込まれる）
// 太さは 400 と 700 だけ。800 も読むと日本語フォントだけで約1.2MBになり、スマホの表示が遅くなるため
import '@fontsource/line-seed-jp/400.css'
import '@fontsource/line-seed-jp/700.css'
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

// 本文: エディトリアルな可読性重視（可変フォント、latin, 300〜700）
const sourceSans = localFont({
  src: './fonts/source-sans-3-latin.woff2',
  weight: '300 700',
  variable: '--font-source-sans',
  display: 'swap',
})

// 日本語は LINE Seed JP（上の @fontsource の import）。以前は Noto Sans JP を指定していたが、
// 読み込み方の都合で実際には使われず、端末の標準フォントで表示されていた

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
      className={`${oswald.variable} ${sourceSans.variable}`}
    >
      <body className="min-h-screen flex flex-col bg-bg text-text-primary font-body antialiased">
        <Providers>
          <Header />
          <main className="flex-1">
            <PageTransition>{children}</PageTransition>
          </main>
          <Footer />
        </Providers>
        {process.env.NEXT_PUBLIC_GA_ID && (
          <>
            <WebVitals />
            <Script
              src={`https://www.googletagmanager.com/gtag/js?id=${process.env.NEXT_PUBLIC_GA_ID}`}
              strategy="afterInteractive"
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
