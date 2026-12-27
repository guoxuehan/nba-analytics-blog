'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useRef, ReactNode } from 'react'

/**
 * サイト内でページを移ったときだけ、本文をフェードインする。
 * 最初の表示では何もしない: サーバーの HTML を opacity:0 で出すと、JavaScript が動くまで本文が見えず、
 * スマホの表示速度（LCP）が約10秒になっていたため（2026-12 の PageSpeed 計測）
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const ref = useRef<HTMLDivElement>(null)
  const first = useRef(true)

  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const el = ref.current
    if (!el) return
    // 動きを減らす設定の読者には、フェードを出さない
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.style.transition = 'none'
    el.style.opacity = '0'
    el.style.transform = 'translateY(6px)'
    const raf = requestAnimationFrame(() => {
      el.style.transition = 'opacity 0.25s ease-out, transform 0.25s ease-out'
      el.style.opacity = '1'
      el.style.transform = 'translateY(0)'
    })
    return () => cancelAnimationFrame(raf)
  }, [pathname])

  return <div ref={ref}>{children}</div>
}
