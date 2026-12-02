/**
 * 記事の見出し（## ）のアンカーと目次。
 * 見出しに id を付けると、目次から飛べるうえ、検索結果に「この節へ移動」のリンクが出ることがある
 */

/** 見出しの文字から id を作る（日本語はそのまま使う。空白はハイフンに） */
export function headingId(text: string): string {
  return text
    .trim()
    .replace(/[\s　]+/g, '-')
    .replace(/[#?&/\\"'<>]/g, '')
}

/** 本文の ## 見出しを順に取り出す（```chart などのコードブロックの中は除く） */
export function extractH2(content: string): { text: string; id: string }[] {
  const out: { text: string; id: string }[] = []
  let fenced = false
  for (const line of content.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced
    if (fenced) continue
    const m = line.match(/^##\s+(.+?)\s*#*\s*$/)
    if (m) out.push({ text: m[1], id: headingId(m[1]) })
  }
  return out
}
