/**
 * 🏷 SEOマークアップ担当: 入稿前に、記事の「検索エンジンへの見せ方」を整える（本文の数字・主張は変えない）
 *
 * 機械的に直すもの:
 *   - 本文の見出しの階層（# は ## に。## の次にいきなり #### が来たら ### に）
 * マーケ担当と同じく Sonnet に見直させるもの（取材メモ・本文にない数字や事実は足さない）:
 *   - タイトル: 30〜40字、主な検索語（選手名・チーム名・テーマ）を前半に、記事の答えが分かる
 *   - 説明文（抜粋）: 100〜150字、記事の答えと根拠の数字を含む
 *   - タグ: 5〜7個、本文の表記どおりの選手名・チーム名と主題
 *   - slug: 英小文字とハイフン、主な語を3〜7語
 *   - 見出し: 「まとめ」「結論」のような中身のない見出しを、その節の要点を言う見出しに（言い換えだけ）
 * どれも「今のままで十分」なら変えない
 */
import { MODEL } from '../auto-generate'
import type { DraftMeta } from '../_parse-draft'
import { callJson } from './_lib'

export type MarkupResult = { meta: DraftMeta; body: string; changes: string[] }

/** 見出しの階層を整える（本文の文字は変えない） */
export function fixHeadings(body: string): { body: string; changes: string[] } {
  const changes: string[] = []
  let fenced = false
  let last = 1 // 直前の見出しの深さ（ページの h1 がタイトル）
  const lines = body.split('\n').map((line) => {
    if (line.startsWith('```')) fenced = !fenced
    if (fenced) return line
    const m = line.match(/^(#{1,6})\s+(.*)$/)
    if (!m) return line
    let depth = m[1].length
    if (depth === 1) {
      depth = 2 // 本文の # はページのタイトルと重なる
      changes.push(`見出し「${m[2]}」を # → ## に`)
    } else if (depth > last + 1) {
      changes.push(`見出し「${m[2]}」を ${'#'.repeat(depth)} → ${'#'.repeat(last + 1)} に（階層の飛び）`)
      depth = last + 1
    }
    last = depth
    return `${'#'.repeat(depth)} ${m[2]}`
  })
  return { body: lines.join('\n'), changes }
}

const numbersIn = (s: string) => new Set((s.match(/\d+(?:\.\d+)?/g) ?? []).map((n) => String(parseFloat(n))))
/** text の数字がすべて source にあるか（タイトル・説明文に、本文にない数字を入れさせない） */
const numbersCovered = (text: string, source: string) => {
  const have = numbersIn(source)
  return [...numbersIn(text)].every((n) => have.has(n))
}

export async function markupDesk(meta: DraftMeta, body: string): Promise<MarkupResult> {
  const fixed = fixHeadings(body)
  let out = fixed.body
  const changes = [...fixed.changes]
  const h2 = [...out.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim())
  const plain = out.replace(/```[\s\S]*?```/g, '').replace(/^:::.*$/gm, '')

  const r = await callJson<{
    title: string
    excerpt: string
    tags: string[]
    slug: string
    headings: { from: string; to: string }[]
    reason: string
  }>({
    model: MODEL,
    effort: 'low',
    maxTokens: 4000,
    system:
      'あなたはスポーツ分析メディア「SPORTS ACADEMIA」（NBA の連載「COURT VISION」が中心。NFL は試験運用）のSEOマークアップ担当だ。記事の中身は変えず、検索結果での見え方（タイトル・説明文・タグ・URL・見出し）だけを整える。' +
      '本文にない数字・事実・主張は一切足さない。今のままで十分なものは、そのまま返す。釣りタイトルや検索語の詰め込みはしない。',
    user: [
      '次の記事のタイトル・説明文・タグ・slug・見出しを見直してほしい。',
      '- title: 30〜40字。主な検索語（選手名・チーム名・テーマ）をなるべく前半に置き、記事の答えが分かるようにする。',
      '- excerpt: 100〜150字。検索した人の問いに、記事が何と答えるかを1〜2文で。答えと根拠の数字（本文にあるもの）を含める。',
      '- tags: 5〜7個。本文の表記どおりの選手名・チーム名と、記事の主題（例:「3P成功率」「クラッチ」）。',
      '- slug: 英小文字・数字・ハイフンだけ。主な語（選手名・チーム名・テーマの英語）を3〜7語。今の slug で十分なら同じものを返す。',
      '- headings: 「まとめ」「結論」「はじめに」のように中身のない見出しだけを、その節の要点を言う見出しに言い換える（from は今の見出しを一字一句そのまま）。数字を足さない。直す必要がなければ空にする。',
      '- reason: 何を変えたか（変えなかったなら「変更なし」）を1文で。',
      '',
      `## 今のタイトル\n${meta.title}`,
      `## 今の説明文\n${meta.excerpt}`,
      `## 今のタグ\n${meta.tags.join(', ')}`,
      `## 今の slug\n${meta.slug}`,
      `## 見出し\n${h2.map((h) => `- ${h}`).join('\n') || '（なし）'}`,
      `## 本文（図を除く）\n${plain.slice(0, 6000)}`,
    ].join('\n'),
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'excerpt', 'tags', 'slug', 'headings', 'reason'],
      properties: {
        title: { type: 'string' },
        excerpt: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        slug: { type: 'string' },
        headings: {
          type: 'array',
          items: { type: 'object', additionalProperties: false, required: ['from', 'to'], properties: { from: { type: 'string' }, to: { type: 'string' } } },
        },
        reason: { type: 'string' },
      },
    },
  })

  const next: DraftMeta = { ...meta }
  const source = `${meta.title}\n${meta.excerpt}\n${plain}`
  const title = r.title.trim()
  if (title && title !== meta.title) {
    if (title.length >= 20 && title.length <= 45 && numbersCovered(title, source)) {
      changes.push(`タイトル: 「${meta.title}」→「${title}」`)
      next.title = title
    } else changes.push(`タイトルの提案は採用せず（長さか数字が基準外）: 「${title}」`)
  }
  const excerpt = r.excerpt.trim()
  if (excerpt && excerpt !== meta.excerpt) {
    if (excerpt.length >= 80 && excerpt.length <= 160 && numbersCovered(excerpt, source)) {
      changes.push(`説明文を更新（${meta.excerpt.length}字 → ${excerpt.length}字）`)
      next.excerpt = excerpt
    } else changes.push('説明文の提案は採用せず（長さか数字が基準外）')
  }
  const tags = [...new Set(r.tags.map((t) => t.trim()).filter(Boolean))].slice(0, 7)
  if (tags.length >= 3 && tags.join(',') !== meta.tags.join(',')) {
    changes.push(`タグ: ${meta.tags.join('・')} → ${tags.join('・')}`)
    next.tags = tags
  }
  const slug = r.slug.trim()
  if (slug && slug !== meta.slug && /^[a-z0-9]+(-[a-z0-9]+){1,7}$/.test(slug) && slug.length <= 70) {
    changes.push(`slug: ${meta.slug} → ${slug}`)
    next.slug = slug
  }
  for (const { from, to } of r.headings) {
    const f = from.trim()
    const t = to.trim()
    if (!f || !t || f === t || !numbersCovered(t, source)) continue
    const re = new RegExp(`^(##\\s+)${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm')
    if (!re.test(out)) continue
    out = out.replace(re, `$1${t}`)
    changes.push(`見出し: 「${f}」→「${t}」`)
  }
  if (changes.length === 0) changes.push(`変更なし（${r.reason}）`)
  return { meta: next, body: out, changes }
}
