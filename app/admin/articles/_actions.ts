'use server'

import { revalidatePath } from 'next/cache'
import { getSupabaseAdmin } from '@/lib/supabase-admin'
import { requireAdminAuth } from '@/lib/admin-auth'
import { isValidSlug } from '@/lib/slug'

// ─── 型 ───────────────────────────────────────────────────────

export type AdminArticle = {
  id: string
  title: string
  slug: string
  category: string
  published: boolean
  published_at: string | null
  created_at: string
}

export type ArticleFormData = {
  id?: string
  title: string
  slug: string
  category: string
  excerpt: string
  content: string
  tags: string[]
  thumbnail_url: string
  published: boolean
  published_at?: string
}

type SaveResult = { success: true; id: string } | { error: string }

// ─── 一覧取得 ─────────────────────────────────────────────────

export async function getAdminArticles(
  filter: 'all' | 'published' | 'draft' = 'all',
): Promise<AdminArticle[]> {
  await requireAdminAuth()

  let query = getSupabaseAdmin()
    .from('articles')
    .select('id, title, slug, category, published, published_at, created_at')
    .order('created_at', { ascending: false })

  if (filter === 'published') query = query.eq('published', true)
  if (filter === 'draft') query = query.eq('published', false)

  const { data, error } = await query
  if (error) return []
  return (data ?? []) as AdminArticle[]
}

// ─── 単件取得（編集画面用） ────────────────────────────────────

export async function getAdminArticle(id: string): Promise<ArticleFormData | null> {
  await requireAdminAuth()

  const { data, error } = await getSupabaseAdmin()
    .from('articles')
    .select('*')
    .eq('id', id)
    .single()

  if (error || !data) return null

  return {
    id: data.id,
    title: data.title ?? '',
    slug: data.slug ?? '',
    category: data.category ?? '',
    excerpt: data.excerpt ?? '',
    content: data.content ?? '',
    tags: data.tags ?? [],
    thumbnail_url: data.thumbnail_url ?? '',
    published: data.published ?? false,
    published_at: data.published_at ?? undefined,
  }
}

// ─── 保存（新規 or 更新） ─────────────────────────────────────

export async function saveArticleAction(input: ArticleFormData): Promise<SaveResult> {
  await requireAdminAuth()

  // 前後の空白を除いて、形を確かめる。先頭に空白が入った slug の記事は開けず、
  // サイトマップ経由で Search Console に 404 として出ていた
  const data = { ...input, slug: input.slug.trim() }
  if (!isValidSlug(data.slug)) {
    return { error: 'slug は英小文字・数字・ハイフンだけで指定してください（例: lakers-doncic-trade-impact）' }
  }

  const now = new Date().toISOString()

  // 管理画面から published=true で保存する場合:
  // - published_at が未来またはnull → now に上書き（即時公開）
  // - published_at が過去 → そのまま保持（既公開記事の編集）
  // これにより .lte('published_at', now) フィルタをすり抜けず確実に表示される
  const resolvedPublishedAt = (() => {
    if (!data.published) return data.published_at ?? null
    if (!data.published_at) return now
    return new Date(data.published_at) <= new Date() ? data.published_at : now
  })()

  const payload = {
    title: data.title,
    slug: data.slug,
    category: data.category,
    excerpt: data.excerpt || null,
    content: data.content,
    tags: data.tags,
    thumbnail_url: data.thumbnail_url || null,
    published: data.published,
    published_at: resolvedPublishedAt,
    updated_at: now,
  }

  if (data.id) {
    const { error } = await getSupabaseAdmin().from('articles').update(payload).eq('id', data.id)
    if (error) return { error: error.message }

    revalidatePath('/admin/articles')
    revalidatePath('/')
    revalidatePath(`/articles/${data.slug}`)
    revalidatePath('/category/[category]', 'page')
    revalidatePath('/tags/[key]', 'page')
    return { success: true, id: data.id }
  }

  const { data: created, error } = await getSupabaseAdmin()
    .from('articles')
    .insert({ ...payload, created_at: now })
    .select('id')
    .single()

  if (error) return { error: error.message }

  revalidatePath('/admin/articles')
  if (data.published) {
    revalidatePath('/')
    revalidatePath(`/articles/${data.slug}`)
    revalidatePath('/category/[category]', 'page')
    revalidatePath('/tags/[key]', 'page')
  }
  return { success: true, id: created.id }
}

// ─── 削除 ─────────────────────────────────────────────────────

export async function deleteArticleAction(id: string): Promise<{ error?: string }> {
  await requireAdminAuth()

  // slug を先に取得して記事詳細ページも revalidate できるようにする
  const { data: article } = await getSupabaseAdmin()
    .from('articles')
    .select('slug')
    .eq('id', id)
    .single()

  const { error } = await getSupabaseAdmin().from('articles').delete().eq('id', id)
  if (error) return { error: error.message }

  revalidatePath('/admin/articles')
  revalidatePath('/')
  revalidatePath('/category/[category]', 'page')
  revalidatePath('/tags/[key]', 'page')
  if (article?.slug) revalidatePath(`/articles/${article.slug}`)
  return {}
}
