import type { MetadataRoute } from 'next'
import { getPostDate } from '@/lib/posts'
import { getPublishedForSitemap } from '@/lib/post-queries'
import { SITE_URL } from '@/lib/constants'
import { isValidSlug } from '@/lib/slug'
import { TEAMS } from '@/lib/teams'
import { PLAYERS, hasNoArticles } from '@/lib/players'

// 1時間ごとに作り直す。指定しないとデプロイ時点の記事一覧のまま固定され、
// 自動公開した新しい記事が検索エンジンに伝わらない
export const revalidate = 3600

const CATEGORIES = ['player_analysis', 'team_analysis', 'tactics', 'data', 'nfl']

/**
 * 公開記事の一覧。デプロイ後の作り直しで読み出しに失敗したときはエラーにして、前回のサイトマップを使い続ける
 * （空の一覧で作り直すと、全記事がサイトマップから消えたように見えるため）。
 * ビルド中だけは、データベースに届かなくてもデプロイが止まらないよう、記事なしで作る（次の作り直しで記事が入る）
 */
async function loadPosts() {
  try {
    return await getPublishedForSitemap(1000)
  } catch (e) {
    if (process.env.NEXT_PHASE === 'phase-production-build') {
      console.warn(`⚠️  サイトマップ: 記事の読み出しに失敗したため、記事なしで作ります（${e instanceof Error ? e.message : e}）`)
      return []
    }
    throw e
  }
}

/**
 * 記事が1本以上ある選手。記事0本の選手ページは中身がなく、Google にソフト404と判定されるので載せない。
 * 記事の一覧が読めないとき（hasNoArticles が false を返す）は、全選手を載せる（従来どおり）
 */
async function playersWithArticles() {
  const empty = await Promise.all(PLAYERS.map((player) => hasNoArticles(player)))
  return PLAYERS.filter((_, i) => !empty[i])
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [posts, players] = await Promise.all([loadPosts(), playersWithArticles()])

  const staticPages: MetadataRoute.Sitemap = [
    {
      url: SITE_URL,
      changeFrequency: 'daily',
      priority: 1.0,
    },
    ...['about', 'editorial-policy'].map((page) => ({
      url: `${SITE_URL}/${page}`,
      changeFrequency: 'monthly' as const,
      priority: 0.5,
    })),
    {
      url: `${SITE_URL}/nba`,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/season`,
      changeFrequency: 'daily' as const,
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/teams`,
      changeFrequency: 'daily' as const,
      priority: 0.7,
    },
    ...TEAMS.map((team) => ({
      url: `${SITE_URL}/teams/${team.slug}`,
      changeFrequency: 'daily' as const,
      priority: 0.6,
    })),
    {
      url: `${SITE_URL}/players`,
      changeFrequency: 'daily' as const,
      priority: 0.7,
    },
    ...players.map((player) => ({
      url: `${SITE_URL}/players/${player.slug}`,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
    })),
    ...CATEGORIES.map((category) => ({
      url: `${SITE_URL}/category/${category}`,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    })),
  ]

  // slug が壊れた記事（先頭に空白が入ったものなど）は開けないので、サイトマップに載せない。
  // 載せると Search Console に「送信された URL が見つかりませんでした（404）」と出る
  const articlePages: MetadataRoute.Sitemap = posts.filter((post) => isValidSlug(post.slug)).map((post) => ({
    url: `${SITE_URL}/articles/${post.slug}`,
    // 書き直した記事は更新日時を伝える（公開日時より新しいとき）
    lastModified: new Date(
      post.updated_at && post.updated_at > getPostDate(post) ? post.updated_at : getPostDate(post),
    ),
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }))

  return [...staticPages, ...articlePages]
}
