'use client'

import { useReportWebVitals } from 'next/web-vitals'

type Metric = Parameters<Parameters<typeof useReportWebVitals>[0]>[0]

const RATING: Record<string, string> = { good: 'good', 'needs-improvement': 'ni', poor: 'poor' }

/**
 * 実際の読者の表示速度（LCP・INP・CLS）を GA4 に送る。
 * Chrome の利用統計（Google の順位に使われる数字）は読者が少ないと出ないため、自分たちで集める。
 * イベント名に評価を入れる（例: cwv_lcp_good）。GA4 側でカスタムディメンションを登録しなくても、イベント名だけで集計できるように。
 * value はミリ秒（CLS は1000倍）。集計は scripts/newsroom/analytics.ts の fetchWebVitals
 */
function report(metric: Metric) {
  if (!['LCP', 'INP', 'CLS'].includes(metric.name)) return
  const gtag = (window as unknown as { gtag?: (...args: unknown[]) => void }).gtag
  if (typeof gtag !== 'function') return
  gtag('event', `cwv_${metric.name.toLowerCase()}_${RATING[metric.rating] ?? 'unknown'}`, {
    value: Math.round(metric.name === 'CLS' ? metric.value * 1000 : metric.value),
    page_path: location.pathname,
    non_interaction: true,
  })
}

export function WebVitals() {
  useReportWebVitals(report)
  return null
}
