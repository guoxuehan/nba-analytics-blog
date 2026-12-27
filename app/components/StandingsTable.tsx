import Link from 'next/link'
import { TEAMS, type Conference, type Standing } from '@/lib/teams'

/**
 * カンファレンスの順位表。highlight のチームの行を強調する（チームページ用）
 * 順位表が取れなかったときは、チームを地区順に並べる
 */
export function ConferenceTable({
  conference,
  label,
  standings,
  highlight,
  headingLevel = 'h2',
}: {
  conference: Conference
  label: string
  standings: Standing[]
  highlight?: string
  headingLevel?: 'h2' | 'h3'
}) {
  const Heading = headingLevel
  const rows = standings.filter((s) => s.conference === conference)
  // 順位表が取れなかったときは、チームを地区順に並べる
  const teams = rows.length > 0
    ? rows.map((s) => ({ team: TEAMS.find((t) => t.slug === s.teamSlug)!, standing: s }))
    : TEAMS.filter((t) => t.conference === conference).map((team) => ({ team, standing: undefined }))

  return (
    <section className="mb-10">
      <Heading className="font-heading font-bold text-text-primary mb-3" style={{ fontSize: '15px', letterSpacing: '0.05em' }}>
        {label}
      </Heading>
      <table className="w-full text-sm font-body">
        <thead>
          <tr className="text-text-secondary border-b border-border text-left" style={{ fontSize: '12px' }}>
            <th className="py-2 pr-2 w-10">{rows.length > 0 ? '順位' : ''}</th>
            <th className="py-2 pr-2">チーム</th>
            {rows.length > 0 && (
              <>
                <th className="py-2 pr-2 text-right">勝</th>
                <th className="py-2 pr-2 text-right">敗</th>
                <th className="py-2 pr-2 text-right">勝率</th>
                <th className="py-2 text-right">差</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {teams.map(({ team, standing }) => (
            <tr
              key={team.slug}
              className={`border-b border-border hover:bg-bg-secondary transition-colors${team.slug === highlight ? ' bg-bg-secondary' : ''}`}
              aria-current={team.slug === highlight ? 'true' : undefined}
            >
              <td className="py-2 pr-2 text-text-secondary">{standing?.seed ?? ''}</td>
              <td className="py-2 pr-2">
                {/* リンクだと分かるよう、下線と矢印を付ける */}
                <Link
                  href={`/teams/${team.slug}`}
                  className="font-bold text-text-primary underline decoration-border underline-offset-4 hover:text-accent hover:decoration-accent transition-colors"
                >
                  {team.ja}
                  <span className="ml-1 text-text-secondary" aria-hidden="true">›</span>
                </Link>
              </td>
              {standing && (
                <>
                  <td className="py-2 pr-2 text-right tabular-nums">{standing.wins}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{standing.losses}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{standing.winPct.toFixed(3).replace(/^0/, '')}</td>
                  <td className="py-2 text-right tabular-nums text-text-secondary">{standing.gamesBehind}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
