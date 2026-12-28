/**
 * タグ一覧ページのURL（/tags/<key>）
 *
 * 日本語のタグをそのまま URL のパスにすると（/tag/逆転率）、Next.js が実行時に作り直したページの
 * キャッシュの印（x-next-cache-tags）に日本語が入り、Vercel で配信するときに
 * 「Invalid character in header content」で落ちていた（2026-12-04〜）。
 * パスを英数字だけにするため、タグを UTF-8 の base64url にした key を使う。
 */
export function tagKey(tag: string): string {
  const bytes = new TextEncoder().encode(tag)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** key からタグに戻す。壊れた key なら null */
export function tagFromKey(key: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return null
  try {
    const b64 = key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (key.length % 4)) % 4)
    const bin = atob(b64)
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
    const tag = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return tag && tagKey(tag) === key ? tag : null
  } catch {
    return null
  }
}

export function tagPath(tag: string): string {
  return `/tags/${tagKey(tag)}`
}
