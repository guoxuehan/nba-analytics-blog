import type { MetadataRoute } from 'next'
import { getPostDate } from '@/lib/posts'
import { getPublishedForSitemap } from '@/lib/post-queries'
import { SITE_URL } from '@/lib/constants'
import { TEAMS } from '@/lib/teams'
import { PLAYERS } from '@/lib/players'

// 1時間ごとに作り直す。指定しないとデプロイ時点の記事一覧のまま固定され、
// 自動公開した新しい記事が検索エンジンに伝わらない
export const revalidate = 3600

const CATEGORIES = ['player_analysis', 'team_analysis', 'tactics', 'data', 'nfl']

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const posts = await getPublishedForSitemap(1000)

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
    ...PLAYERS.map((player) => ({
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

  const articlePages: MetadataRoute.Sitemap = posts.map((post) => ({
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
