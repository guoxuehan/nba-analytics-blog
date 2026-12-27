// 順位表を1時間ごとに作り直す
export const revalidate = 3600

import type { Metadata } from 'next'
import { pageAlternates } from '@/lib/seo'
import { ConferenceTable } from '@/app/components/StandingsTable'
import { getStandings, type Conference } from '@/lib/teams'

export const metadata: Metadata = {
  title: 'NBA全30チーム 順位と記事',
  description: 'NBA全30チームの最新順位と、チームごとの分析記事の一覧です。',
  alternates: pageAlternates('/teams'),
}

const CONFERENCES: { key: Conference; label: string }[] = [
  { key: 'East', label: 'イースタン・カンファレンス' },
  { key: 'West', label: 'ウエスタン・カンファレンス' },
]

export default async function TeamsPage() {
  const standings = await getStandings()

  return (
    <div className="container-content py-12">
      <div className="flex items-center gap-3 pb-3 border-b border-border mb-8">
        <div style={{ width: '4px', height: '22px', background: 'var(--accent)', borderRadius: '1px' }} aria-hidden="true" />
        <h1 className="font-heading font-bold text-text-primary uppercase" style={{ fontSize: '13px', letterSpacing: '0.1em' }}>
          NBA チーム
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-12">
        {CONFERENCES.map((c) => (
          <ConferenceTable key={c.key} conference={c.key} label={c.label} standings={standings} />
        ))}
      </div>

      <p className="text-text-secondary font-body" style={{ fontSize: '12px' }}>
        {standings.length > 0
          ? '順位はESPNの公開データをもとに1時間ごとに更新しています。'
          : '順位表を取得できなかったため、チームを地区順に表示しています。'}
      </p>
    </div>
  )
}
