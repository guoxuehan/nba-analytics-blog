'use client'

import dynamic from 'next/dynamic'

/**
 * :::viz 名前 の1行を、対応する作品型の図にする。図ごとにデータと部品を分けて読み込み、
 * 記事で使う図のデータだけがブラウザに届くようにする（全部の図のデータを読むと約300KBになり、ページが重くなるため）。
 * サーバーでの描画（SSR）はそのまま行うので、検索エンジンや最初の表示には図が入る
 */
const VIZ: Record<string, React.ComponentType> = {
  'scoring-clock': dynamic(() => import('./viz/scoring-clock')),
  'decided-at': dynamic(() => import('./viz/decided-at')),
  'comeback-map': dynamic(() => import('./viz/comeback-map')),
  'possession-outcomes': dynamic(() => import('./viz/possession-outcomes')),
  'late-down3': dynamic(() => import('./viz/late-down3')),
  'threes-map': dynamic(() => import('./viz/threes-map')),
  'team-threes-scatter': dynamic(() => import('./viz/team-threes-scatter')),
  'fatigue-map': dynamic(() => import('./viz/fatigue-map')),
}

/** 知らない名前は何も表示しない */
export function VizBlock({ name }: { name: string }) {
  const Viz = VIZ[name]
  return Viz ? <Viz /> : null
}
