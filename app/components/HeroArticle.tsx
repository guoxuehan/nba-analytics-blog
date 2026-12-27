'use client'

import { useEffect, useRef } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { type Post, getCategoryGradient, getCategoryAccent, getCategoryLabel, formatDate, getPostDate, getHeroVisual } from '@/lib/posts'

type Props = { post: Post }

export function HeroArticle({ post }: Props) {
  const parallaxRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = parallaxRef.current
    if (!el) return
    // 動きを減らす設定の読者には、背景を動かさない
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // スクロールのたびに書き換えず、描画1回につき1回だけ動かす
    let frame = 0
    const handleScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        el.style.translate = `0 ${window.scrollY * 0.08}px`
      })
    }
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', handleScroll)
      cancelAnimationFrame(frame)
    }
  }, [])

  const accent = getCategoryAccent(post.category)
  const visual = getHeroVisual(post.thumbnail_url)

  return (
    <section aria-label="注目記事">
      <Link
        href={`/articles/${post.slug}`}
        className="group relative block overflow-hidden"
        style={{ height: 'clamp(420px, 56vh, 600px)' }}
      >
        {/* カテゴリグラデーション背景（パララックス） */}
        <div
          className="absolute"
          style={{ inset: '-8%', willChange: 'translate' }}
          ref={parallaxRef}
          aria-hidden="true"
        >
          <div
            className="w-full h-full transition-transform duration-[600ms] ease-out group-hover:scale-[1.02]"
            style={{ background: getCategoryGradient(post.category) }}
          />
        </div>

        {/* 記事の図（またはタイトルの主役の数字）。タイトルの上の空いた場所に置く */}
        {visual && (
          <div
            className="absolute left-0 right-0 transition-transform duration-[600ms] ease-out group-hover:scale-[1.02]"
            style={{ top: '4%', bottom: '44%' }}
            aria-hidden="true"
          >
            <Image src={visual} alt="" fill loading="eager" fetchPriority="high" className="object-contain" sizes="(max-width: 768px) 100vw, 1200px" />
          </div>
        )}

        {/* ノイズテクスチャ的なオーバーレイ（深みを出す） */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(to top, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.30) 50%, rgba(0,0,0,0.05) 100%)',
          }}
          aria-hidden="true"
        />

        {/* アクセントライン（左下） */}
        <div
          className="absolute left-0 bottom-0"
          style={{ width: '4px', height: '100%', background: accent, opacity: 0.7 }}
          aria-hidden="true"
        />

        {/* コンテンツ */}
        <div className="container-content absolute bottom-0 left-0 right-0 pb-10 pt-16">
          {/* カテゴリバッジ */}
          <span
            className="inline-block text-[11px] font-bold uppercase tracking-[0.1em] px-2 py-0.5 mb-4"
            style={{
              background: accent,
              color: '#fff',
              borderRadius: '2px',
              fontFamily: 'var(--font-heading)',
            }}
          >
            {getCategoryLabel(post.category)}
          </span>

          {/* タイトル */}
          <h1
            className="font-heading font-bold text-white leading-[1.2] uppercase max-w-4xl"
            style={{
              fontSize: 'clamp(30px, 4.5vw, 54px)',
              letterSpacing: '0',
              textShadow: '0 2px 20px rgba(0,0,0,0.5)',
            }}
          >
            {post.title}
          </h1>

          {/* 抜粋 */}
          {post.excerpt && (
            <p className="mt-4 text-white/75 text-[15px] leading-relaxed max-w-2xl line-clamp-2">
              {post.excerpt}
            </p>
          )}

          {/* 日付 */}
          <time
            dateTime={getPostDate(post)}
            className="mt-5 block text-white/50 text-[11px] uppercase tracking-[0.1em] font-body"
          >
            {formatDate(getPostDate(post))}
          </time>
        </div>
      </Link>
    </section>
  )
}
