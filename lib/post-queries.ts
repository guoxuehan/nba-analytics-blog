import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { getSupabase } from '@/lib/supabase'
import type { Post, PostDetail } from '@/lib/posts'
import { isValidSlug } from '@/lib/slug'

/**
 * 記事の読み出し（サーバー専用）
 *
 * データベース（Supabase）の読み出しを減らすため、一覧はすべて「公開記事の一覧（本文なし）」を1回だけ取って
 * 10分間使い回し、カテゴリ・タグ・関連記事などはその一覧から絞り込む。
 * （ページごと・ビルドごとに何十回も一覧を取っていて、Supabase の Disk IO の上限を使い切りかけたため）
 */
// キャッシュの長さは、そのデータを使うページの作り直しの間隔にもなる（ページの revalidate より短いと、こちらが優先される）。
// 10分にしていた頃は全ページが10分ごとに作り直され、サーバーの計算時間（Vercel の無料枠 月4時間）を使い切りかけた（2026-12-27）
/** トップ・NBA・カテゴリ・RSS・サイトマップ: 新しい記事が公開時刻から30分以内に出る */
const LIST_SECONDS = 1800
/** 記事ページの関連記事・新着、タグ・選手・チームの記事一覧、記事本文: 1時間 */
const SLOW_SECONDS = 3600
const LIST_LIMIT = 1000

export type TaggedPost = Post & { tags: string[] | null; updated_at?: string | null }

async function readList(): Promise<TaggedPost[]> {
  const { data, error } = await getSupabase()
    .from('articles')
    .select('id, title, excerpt, category, published_at, created_at, updated_at, thumbnail_url, slug, published, tags')
    .eq('published', true)
    .order('published_at', { ascending: false })
    .limit(LIST_LIMIT)
  if (error) throw new Error(error.message)
  return (data ?? []) as TaggedPost[]
}

const fetchList = unstable_cache(readList, ['published-posts-v2'], { revalidate: LIST_SECONDS, tags: ['posts'] })
const fetchListSlow = unstable_cache(readList, ['published-posts-slow-v1'], { revalidate: SLOW_SECONDS, tags: ['posts'] })

const onlyPublished = (list: TaggedPost[]) => {
  const now = new Date().toISOString()
  return list.filter((p) => p.published_at && p.published_at <= now)
}

/** 公開中の記事（予約公開でまだ時刻が来ていないものは除く）。新しい順。本文は含まない */
export const getPublishedList = cache(async (): Promise<TaggedPost[]> => {
  try {
    return onlyPublished(await fetchList())
  } catch {
    return []
  }
})

/** getPublishedList と同じ中身を1時間キャッシュしたもの（記事・タグ・選手・チームのページ用） */
const getPublishedListSlow = cache(async (): Promise<TaggedPost[]> => {
  try {
    return onlyPublished(await fetchListSlow())
  } catch {
    return []
  }
})

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const strip = ({ tags: _tags, ...p }: TaggedPost): Post => p

/**
 * サイトマップ用: 公開中の記事と最終更新日時（書き直した記事は更新日時を伝える）。
 * 読み出しに失敗したときは空の一覧を返さず、エラーにする。
 * 空のサイトマップが1時間キャッシュされると、全記事がサイトマップから消えたように見えるため
 * （エラーなら前回作ったサイトマップがそのまま使われる）
 */
export async function getPublishedForSitemap(limit = 1000): Promise<{ slug: string; published_at: string | null; created_at: string; updated_at?: string | null }[]> {
  const now = new Date().toISOString()
  return (await fetchList()).filter((p) => p.published_at && p.published_at <= now).slice(0, limit)
}

export async function getPublishedPosts(limit = 20): Promise<Post[]> {
  return (await getPublishedList()).slice(0, limit).map(strip)
}

/**
 * 関連記事: 共通のタグが多い順（1タグ3点）＋同じカテゴリ（1点）。同点なら新しい順。
 * 「同じカテゴリの新しい順」だけだと、古い記事にどこからもリンクが届かなくなるため（SEOプロダクト担当の点検）
 */
export async function getRelatedPosts(category: string, currentSlug: string, limit = 3, tags: string[] = []): Promise<Post[]> {
  const mine = new Set(tags)
  return (await getPublishedListSlow())
    .filter((p) => p.slug !== currentSlug)
    .map((p, i) => ({ p, i, score: (p.tags ?? []).filter((t) => mine.has(t)).length * 3 + (p.category === category ? 1 : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => strip(x.p))
}

export async function getPostsByCategory(category: string, limit = 20): Promise<Post[]> {
  return (await getPublishedList()).filter((p) => p.category === category).slice(0, limit).map(strip)
}

export async function getPostsByTag(tag: string, limit = 20): Promise<Post[]> {
  return (await getPublishedListSlow()).filter((p) => (p.tags ?? []).includes(tag)).slice(0, limit).map(strip)
}

export async function getRecentPosts(excludeSlug: string, limit = 5): Promise<Post[]> {
  return (await getPublishedListSlow()).filter((p) => p.slug !== excludeSlug).slice(0, limit).map(strip)
}

/** 選手ページ・チームページの絞り込み用（タグつき） */
export async function getRecentTaggedPosts(limit = 500): Promise<TaggedPost[]> {
  return (await getPublishedListSlow()).slice(0, limit)
}

const fetchPost = unstable_cache(
  async (slug: string): Promise<PostDetail | null> => {
    const { data, error } = await getSupabase()
      .from('articles')
      .select('id, title, excerpt, category, published_at, created_at, updated_at, thumbnail_url, slug, published, content, tags')
      .eq('slug', slug)
      .eq('published', true)
      .maybeSingle()
    if (error) throw new Error(error.message)
    return (data as PostDetail | null) ?? null
  },
  ['post-by-slug-v1'],
  { revalidate: SLOW_SECONDS, tags: ['posts'] },
)

/**
 * 記事1本（本文つき）。メタデータと本文の描画で2回呼ばれても、読み出しは1回。
 * 記事がないときだけ null（→ 404）。データベースの読み出しエラーは投げ直す。
 * 以前はエラーも null にしていたため、一時的な障害で実在する記事が 404 になり、
 * その 404 が10分キャッシュされて Search Console に「見つかりませんでした（404）」と出ていた。
 * エラーにすれば、前回作ったページがそのまま使われ、次のアクセスで作り直される
 */
export const getPostBySlug = cache(async (slug: string): Promise<PostDetail | null> => {
  if (!isValidSlug(slug)) return null
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    const hit = (await fetchAllPostsForBuild()).get(slug)
    if (hit) return hit
  }
  return await fetchPost(slug)
})

/**
 * ビルド中だけ使う: 公開中の全記事（本文つき）を1回の読み出しで取る。
 * 全記事をビルドで作るので、1本ずつ読むと記事の数だけデータベースを読むことになるため。
 * ビルドの作業プロセスごとに1回だけ読む（失敗したら空にして、1本ずつの読み出しに戻す）
 */
let buildDetails: Promise<Map<string, PostDetail>> | null = null
function fetchAllPostsForBuild(): Promise<Map<string, PostDetail>> {
  buildDetails ??= (async () => {
    const { data, error } = await getSupabase()
      .from('articles')
      .select('id, title, excerpt, category, published_at, created_at, updated_at, thumbnail_url, slug, published, content, tags')
      .eq('published', true)
      .limit(LIST_LIMIT)
    if (error) throw new Error(error.message)
    return new Map(((data ?? []) as PostDetail[]).map((p) => [p.slug, p]))
  })().catch(() => new Map())
  return buildDetails
}
