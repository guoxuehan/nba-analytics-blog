'use client'

import ScoringClockViz from './viz/scoring-clock'
import DecidedAtViz from './viz/decided-at'
import ComebackMapViz from './viz/comeback-map'
import PossessionOutcomesViz from './viz/possession-outcomes'
import LateDown3Viz from './viz/late-down3'
import ThreesMapViz from './viz/threes-map'
import TeamThreesScatterViz from './viz/team-threes-scatter'
import FatigueMapViz from './viz/fatigue-map'

/**
 * :::viz 名前 の1行を、対応する作品型の図にする（すべての図を同期で読み込む版）。
 * サムネイル作成（サーバーで静的に描く）と、全部の図を並べる「データで見る今季」ページで使う。
 * 記事ページは、使う図だけを読み込む VizBlock（./VizBlock）を使う
 */
export function VizBlockStatic({ name }: { name: string }) {
  if (name === 'scoring-clock') return <ScoringClockViz />
  if (name === 'decided-at') return <DecidedAtViz />
  if (name === 'comeback-map') return <ComebackMapViz />
  if (name === 'possession-outcomes') return <PossessionOutcomesViz />
  if (name === 'late-down3') return <LateDown3Viz />
  if (name === 'threes-map') return <ThreesMapViz />
  if (name === 'team-threes-scatter') return <TeamThreesScatterViz />
  if (name === 'fatigue-map') return <FatigueMapViz />
  return null
}
