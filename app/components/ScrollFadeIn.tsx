'use client'

import { useEffect, useRef, ReactNode } from 'react'

type Props = {
  children: ReactNode
  className?: string
  delay?: number
}

/**
 * スクロールして画面に入ったときにフェードインする。
 * サーバーの HTML は見える状態で出し、JavaScript が動いた時点で画面の外にあるものだけを隠す。
 * 最初から opacity:0 で出すと、最初の画面のカードが JavaScript が動くまで見えず、
 * スマホの表示速度（LCP）が9秒前後になっていたため（2026-12 の PageSpeed 計測）
 */
export function ScrollFadeIn({ children, className, delay = 0 }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // 最初の画面に入っているものと、動きを減らす設定の読者には、そのまま見せる
    if (el.getBoundingClientRect().top < window.innerHeight) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    el.style.opacity = '0'
    el.style.transform = 'translateY(18px)'
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.style.transition = `opacity 0.45s ease ${delay}ms, transform 0.45s ease ${delay}ms`
          el.style.opacity = '1'
          el.style.transform = 'translateY(0)'
          observer.unobserve(el)
        }
      },
      { threshold: 0.08 },
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [delay])

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}
