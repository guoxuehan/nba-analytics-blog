// サーバーで描画する（'use client' にしない）。Markdown の変換部品（react-markdown・remark-gfm）を
// 読者のブラウザに送らず、本文全体のハイドレーションもしないので、スマホの表示と操作が軽くなる。
// グラフ・図・商品枠は、それぞれのファイルで 'use client' にしてある部品だけがブラウザで動く。
// 管理画面のプレビュー（クライアント部品）から読み込むときは、そのままブラウザで動く
import Link from 'next/link'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Components } from 'react-markdown'
import { SHOP_LINE } from '@/lib/affiliates'
import { CHART_BLOCK, ChartSpec, parseChart } from '@/lib/chart'
import { VIZ_LINE } from '@/lib/viz'
import { headingId } from '@/lib/headings'
import { VizBlock } from './VizBlock'
import { ArticleChart } from './ArticleChart'
import { ShopBox } from './ShopBox'

// カスタムコンポーネント定義
/** React の子要素から文字だけを取り出す（見出しの id を作るため） */
function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node && typeof node === 'object' && 'props' in node) return textOf((node as { props: { children?: React.ReactNode } }).props.children)
  return ''
}

const components: Components = {
  // 見出しに id を付ける（目次から飛べるように。検索結果に節へのリンクが出ることもある）
  h2({ children }) {
    return <h2 id={headingId(textOf(children))}>{children}</h2>
  },
  // 自社記事へのリンクはサイト内の遷移にする（先読みが効く）。外部リンクは新しいタブで開く
  a({ href, children }) {
    if (href?.startsWith('/')) return <Link href={href}>{children}</Link>
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  },
  // 画像 → figure + figcaption
  img({ src, alt }) {
    return (
      <figure>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src ?? ''} alt={alt ?? ''} loading="lazy" />
        {alt && <figcaption>{alt}</figcaption>}
      </figure>
    )
  },
}

type Props = { content: string }

type Part =
  | { type: 'md'; text: string }
  | { type: 'shop'; keyword: string }
  | { type: 'chart'; spec: ChartSpec }
  | { type: 'viz'; name: string }

/**
 * 本文を Markdown・`:::shop キーワード` の行（関連商品の枠）・```chart ブロック（グラフ）・`:::viz 名前` の行（作品型の図）に分ける。
 * 形式の崩れた chart ブロックは何も表示しない（読者に JSON を見せない）
 */
function splitParts(content: string): Part[] {
  const blocks = [
    ...[...content.matchAll(new RegExp(SHOP_LINE.source, 'gm'))].map((m) => ({ m, kind: 'shop' as const })),
    ...[...content.matchAll(new RegExp(CHART_BLOCK.source, 'gm'))].map((m) => ({ m, kind: 'chart' as const })),
    ...[...content.matchAll(new RegExp(VIZ_LINE.source, 'gm'))].map((m) => ({ m, kind: 'viz' as const })),
  ].sort((a, b) => a.m.index! - b.m.index!)

  const parts: Part[] = []
  let last = 0
  for (const { m, kind } of blocks) {
    if (m.index! < last) continue
    parts.push({ type: 'md', text: content.slice(last, m.index) })
    if (kind === 'shop') {
      parts.push({ type: 'shop', keyword: m[1] })
    } else if (kind === 'viz') {
      parts.push({ type: 'viz', name: m[1] })
    } else {
      const result = parseChart(m[1])
      if ('spec' in result) parts.push({ type: 'chart', spec: result.spec })
    }
    last = m.index! + m[0].length
  }
  parts.push({ type: 'md', text: content.slice(last) })
  return parts.filter((part) => part.type !== 'md' || part.text.trim())
}

export function ArticleContent({ content }: Props) {
  return (
    <div className="article-prose">
      {splitParts(content).map((part, i) =>
        part.type === 'shop' ? (
          // アフィリエイト ID が未設定なら ShopBox は何も表示しない（行も本文に出さない）
          <ShopBox key={i} keyword={part.keyword} />
        ) : part.type === 'chart' ? (
          <ArticleChart key={i} spec={part.spec} />
        ) : part.type === 'viz' ? (
          <VizBlock key={i} name={part.name} />
        ) : (
          <ReactMarkdown key={i} remarkPlugins={[remarkGfm]} components={components}>
            {part.text}
          </ReactMarkdown>
        ),
      )}
    </div>
  )
}
