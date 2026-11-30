import type { Metadata } from 'next'
import { NoTrackToggle } from './NoTrackToggle'

/**
 * 🙈 このブラウザを GA4 の計測から外すページ（運営者用）
 * 一度「計測しない」にすると、このブラウザからのアクセスは GA4 に送られなくなる（localStorage に記録）。
 * サイトのどこからもリンクせず、検索結果にも出さない
 */
export const metadata: Metadata = {
  title: '計測の設定',
  robots: { index: false, follow: false },
}

export default function NoTrackPage() {
  return (
    <div className="container-content py-12">
      <div style={{ maxWidth: '560px' }}>
        <div className="flex items-center gap-3 pb-3 border-b border-border mb-8">
          <div style={{ width: '4px', height: '22px', background: 'var(--accent)', borderRadius: '1px' }} aria-hidden="true" />
          <h1 className="font-heading font-bold text-text-primary uppercase" style={{ fontSize: '13px', letterSpacing: '0.1em' }}>
            このブラウザの計測
          </h1>
        </div>
        <div className="article-prose">
          <p>運営者の閲覧がアクセス数に混ざらないよう、このブラウザからのアクセスを Google Analytics に送らないようにできます。</p>
          <p>設定はこのブラウザ（端末・ブラウザごと）に保存されます。スマホとパソコンなど、使う端末ごとに一度ずつ開いてください。ブラウザのデータを消すと元に戻ります。</p>
        </div>
        <NoTrackToggle />
      </div>
    </div>
  )
}
