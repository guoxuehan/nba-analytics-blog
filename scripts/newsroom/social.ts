/**
 * 📣 マーケ担当（投稿係）: 配信Issue（マーケ:配信待ち）の投稿文を、記事の公開時刻を過ぎたら SNS に投稿する
 *
 * 投稿先（認証情報が設定されているものだけ使う）
 *   - Bluesky: BLUESKY_HANDLE + BLUESKY_APP_PASSWORD（無料）
 *   - X（Buffer 経由）: BUFFER_API_KEY（無料プラン。X 開発者の登録が要らない）。Buffer に X が複数つながっているときは BUFFER_CHANNEL_ID も
 *   - X（直接）:       X_API_KEY / X_API_SECRET / X_ACCESS_TOKEN / X_ACCESS_TOKEN_SECRET（URL付き投稿は1件 約$0.20）。Buffer があれば使わない
 *
 * - 投稿するのは配信Issueの「最初の投稿文」。別のパターンを使いたいときは、Issue本文で順番を入れ替えるか書き換える
 * - 1日（日本時間）に投稿する記事数は SOCIAL_DAILY_POST_LIMIT 本まで（X を使うときは費用に注意）
 * - 投稿したら URL をコメントし、ラベルを「マーケ:配信済」にしてクローズする
 * - 失敗した配信Issueは「要確認」にして、毎時の再試行を止める（「マーケ:配信待ち」を付け直すと再挑戦する）
 * - DRY_RUN=1 なら投稿せずに表示だけする
 */
import * as crypto from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { createClient } from '@supabase/supabase-js'
import { LABELS, appendSummary, commentIssue, ensureLabels, gh, ghJson, todayJST, withBodyFile } from './_lib'
import { REPROMOTE_MARK } from './post-insights'

const DRY_RUN = process.env.DRY_RUN === '1'

type PromoIssue = { number: number; title: string; body: string }
export type Article = { title: string; excerpt: string | null; url: string; slug: string }
export type Channel = {
  name: string
  /** 投稿前の長さチェック。問題があれば理由を返す */
  check: (text: string) => string | null
  post: (text: string, article: Article, opts?: PostOptions) => Promise<string>
  /** 公開時刻に合わせて予約投稿する（Buffer 経由の X だけ）。予約した投稿の id を返す */
  schedule?: (text: string, article: Article, dueAt: Date) => Promise<string>
  /** 予約した投稿の結果。sent なら投稿の URL、error なら理由 */
  scheduled?: (id: string) => Promise<{ status: string; link: string | null; error: string | null }>
  /** 予約した投稿を取り消す（予約の記録に失敗したとき、二重投稿を防ぐため） */
  unschedule?: (id: string) => Promise<void>
}
/**
 * aiGenerated: AI が書いた投稿か（既定 true）。決まった型に数字を入れるだけの投稿（試合速報）は false
 * replyLink: X（Buffer 経由）だけが使う。1投稿目はそのまま、返信（2投稿目）にこの文とリンクを置く（試合速報 → チームページ）。
 *   ほかのチャンネルは使わない（Bluesky の速報にはリンクを付けない）
 */
export type PostOptions = { aiGenerated?: boolean; replyLink?: { url: string; text: string } }

// ═══ Bluesky ═══════════════════════════════════════════════════════════
const BSKY_SERVICE = 'https://bsky.social/xrpc'
const BSKY_MAX_GRAPHEMES = 300
const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' })
const graphemes = (s: string) => [...segmenter.segment(s)].length

/** リンクとハッシュタグを、Bluesky のリッチテキスト（UTF-8 のバイト位置）にする */
function bskyFacets(text: string) {
  const facets: object[] = []
  const byteIndex = (charIndex: number) => Buffer.byteLength(text.slice(0, charIndex), 'utf8')
  for (const m of text.matchAll(/https?:\/\/[^\s]+/g)) {
    facets.push({
      index: { byteStart: byteIndex(m.index!), byteEnd: byteIndex(m.index! + m[0].length) },
      features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }],
    })
  }
  for (const m of text.matchAll(/(^|\s)#([^\s#]+)/g)) {
    const start = m.index! + m[1].length
    facets.push({
      index: { byteStart: byteIndex(start), byteEnd: byteIndex(start + 1 + m[2].length) },
      features: [{ $type: 'app.bsky.richtext.facet#tag', tag: m[2] }],
    })
  }
  return facets
}

async function bskyCall<T>(method: string, body: object, token?: string): Promise<T> {
  const res = await fetch(`${BSKY_SERVICE}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  })
  const json = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string }
  if (!res.ok) throw new Error(`Bluesky ${method} ${res.status}: ${json.message ?? json.error ?? ''}`)
  return json
}

/** 記事のサムネイル（グラフ入りの絵、public/images/thumbnails/<slug>.jpg）。Bluesky の画像の上限（約1MB）を超えるものは使わない */
function thumbnailOf(slug: string): Buffer | null {
  const file = path.join(process.cwd(), 'public', 'images', 'thumbnails', `${slug}.jpg`)
  if (!fs.existsSync(file)) return null
  const buf = fs.readFileSync(file)
  return buf.length <= 950_000 ? buf : null
}

/** 画像を Bluesky に上げて、投稿に添えるための参照（blob）を得る */
async function bskyUploadImage(image: Buffer, token: string): Promise<object> {
  const res = await fetch(`${BSKY_SERVICE}/com.atproto.repo.uploadBlob`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${token}` },
    body: new Uint8Array(image),
  })
  const json = (await res.json().catch(() => ({}))) as { blob?: object; message?: string; error?: string }
  if (!res.ok || !json.blob) throw new Error(`Bluesky uploadBlob ${res.status}: ${json.message ?? json.error ?? ''}`)
  return json.blob
}

function blueskyChannel(handle: string, appPassword: string): Channel {
  let session: { accessJwt: string; did: string; handle: string } | null = null
  return {
    name: 'Bluesky',
    check: (text) => {
      const n = graphemes(text)
      return n > BSKY_MAX_GRAPHEMES ? `Bluesky の上限を超えています（${n}/${BSKY_MAX_GRAPHEMES}文字）` : null
    },
    post: async (text, article) => {
      session ??= await bskyCall<{ accessJwt: string; did: string; handle: string }>(
        'com.atproto.server.createSession',
        { identifier: handle, password: appPassword },
      )
      const { did, accessJwt, handle: actor } = session
      // リンクカードに記事のサムネイルを付ける（タイムラインで目に留まるように）。失敗しても画像なしで投稿する
      let thumb: object | undefined
      const image = thumbnailOf(article.slug)
      if (image) {
        try {
          thumb = await bskyUploadImage(image, accessJwt)
        } catch (err) {
          console.warn(`  ⚠️  Bluesky: サムネイルを上げられませんでした（画像なしで投稿します）: ${err instanceof Error ? err.message : err}`)
        }
      }
      const { uri } = await bskyCall<{ uri: string }>(
        'com.atproto.repo.createRecord',
        {
          repo: did,
          collection: 'app.bsky.feed.post',
          record: {
            $type: 'app.bsky.feed.post',
            text,
            facets: bskyFacets(text),
            langs: ['ja'],
            createdAt: new Date().toISOString(),
            // 記事のリンクカード（サムネイル付き）。リンクのない投稿（試合速報）には付けない
            ...(article.url
              ? {
                  embed: {
                    $type: 'app.bsky.embed.external',
                    external: { uri: article.url, title: article.title, description: article.excerpt ?? '', ...(thumb ? { thumb } : {}) },
                  },
                }
              : {}),
          },
        },
        accessJwt,
      )
      const rkey = uri.split('/').pop()
      return `https://bsky.app/profile/${actor}/post/${rkey}`
    },
  }
}

// ═══ X ═════════════════════════════════════════════════════════════════
const X_ENDPOINT = 'https://api.x.com/2/tweets'
const X_MAX_WEIGHT = 280

/** X の重み付き文字数（全角は2、URL は一律23） */
export function xWeightedLength(text: string): number {
  const urls = text.match(/https?:\/\/\S+/g) ?? []
  const rest = urls.reduce((t, u) => t.replace(u, ''), text)
  let weight = urls.length * 23
  for (const ch of rest) {
    const cp = ch.codePointAt(0)!
    const narrow =
      cp <= 0x10ff || (cp >= 0x2000 && cp <= 0x200d) || (cp >= 0x2010 && cp <= 0x201f) || (cp >= 0x2032 && cp <= 0x2037)
    weight += narrow ? 1 : 2
  }
  return weight
}

const enc = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

type XKeys = Record<'apiKey' | 'apiSecret' | 'token' | 'tokenSecret', string>

/** OAuth 1.0a（ユーザーコンテキスト）の Authorization ヘッダー。JSON ボディは署名対象に含めない */
function oauthHeader(method: string, url: string, keys: XKeys): string {
  const params: Record<string, string> = {
    oauth_consumer_key: keys.apiKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: keys.token,
    oauth_version: '1.0',
  }
  const paramString = Object.keys(params)
    .sort()
    .map((k) => `${enc(k)}=${enc(params[k])}`)
    .join('&')
  const base = [method.toUpperCase(), enc(url), enc(paramString)].join('&')
  params.oauth_signature = crypto
    .createHmac('sha1', `${enc(keys.apiSecret)}&${enc(keys.tokenSecret)}`)
    .update(base)
    .digest('base64')
  return 'OAuth ' + Object.keys(params).sort().map((k) => `${enc(k)}="${enc(params[k])}"`).join(', ')
}

function xChannel(keys: XKeys): Channel {
  return {
    name: 'X',
    check: (text) => {
      const w = xWeightedLength(text)
      return w > X_MAX_WEIGHT ? `X の上限を超えています（${w}/${X_MAX_WEIGHT}）` : null
    },
    post: async (text) => {
      const res = await fetch(X_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: oauthHeader('POST', X_ENDPOINT, keys), 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const json = (await res.json().catch(() => ({}))) as { data?: { id?: string }; detail?: string; title?: string }
      if (res.status !== 201 || !json.data?.id) {
        throw new Error(`X API ${res.status}: ${json.detail ?? json.title ?? JSON.stringify(json).slice(0, 300)}`)
      }
      return `https://x.com/i/web/status/${json.data.id}`
    },
  }
}

// ═══ X（Buffer 経由） ══════════════════════════════════════════════════
// Buffer の API（https://developers.buffer.com）。キーには account:read / posts:read / posts:write / assets:read / assets:write の権限が要る
const BUFFER_API = 'https://api.buffer.com'
const BUFFER_UPLOADS = 'https://uploads.buffer.com/uploads'

async function bufferQuery<T>(apiKey: string, query: string, variables: object = {}): Promise<T> {
  const res = await fetch(BUFFER_API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, variables }),
  })
  const json = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] }
  if (!res.ok || json.errors?.length || !json.data) {
    throw new Error(`Buffer API ${res.status}: ${json.errors?.map((e) => e.message).join(' / ') ?? JSON.stringify(json).slice(0, 300)}`)
  }
  return json.data
}

/** 画像を Buffer に上げて、投稿に添える asset の id を得る（tus の1回のリクエストで送る） */
async function bufferUploadImage(apiKey: string, organizationId: string, image: Buffer, filename: string): Promise<string> {
  const b64 = (v: string) => Buffer.from(v).toString('base64')
  const res = await fetch(BUFFER_UPLOADS, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Tus-Resumable': '1.0.0',
      'Content-Type': 'application/offset+octet-stream',
      'Upload-Length': String(image.length),
      'Upload-Metadata': `filename ${b64(filename)},organizationId ${b64(organizationId)}`,
    },
    body: new Uint8Array(image),
  })
  const json = (await res.json().catch(() => ({}))) as { id?: string; status?: string; error?: string }
  if (!res.ok || !json.id || json.status === 'failed') throw new Error(`Buffer upload ${res.status}: ${json.error ?? JSON.stringify(json).slice(0, 200)}`)
  return json.id
}

/**
 * X への投稿の形: 1投稿目は図（記事のサムネイル）と結論の文だけ、記事のリンクは返信（2投稿目）に置く。
 * X は外部リンクのある投稿をおすすめ欄で広げにくいため（2026-12）。AI で作った投稿であることも示す
 */
export function bufferThreadInput(
  text: string,
  url: string | undefined,
  channelId: string,
  assetId: string | null,
  aiGenerated = true,
  dueAt?: Date,
  replyText = '記事では、元のデータと図をくわしく見られます',
) {
  const lead = url ? text.split(url).join('').replace(/\n{3,}/g, '\n\n').trim() : text
  const assets = assetId ? [{ image: { id: assetId } }] : []
  const thread = url
    ? [
        { text: lead, assets },
        { text: `${replyText}\n${url}`, assets: [] },
      ]
    : [{ text: lead, assets }]
  return {
    text: lead,
    channelId,
    schedulingType: 'automatic',
    ...(dueAt ? { mode: 'customScheduled', dueAt: dueAt.toISOString() } : { mode: 'shareNow' }),
    aiAssisted: aiGenerated,
    assets,
    metadata: { twitter: { thread, isAiGenerated: aiGenerated } },
  }
}

function bufferXChannel(apiKey: string, channelIdEnv?: string): Channel {
  let target: { organizationId: string; channelId: string; name: string } | null = null

  /** 投稿先の X のチャンネル（Buffer の組織と、つながっている X のアカウント） */
  async function resolveTarget() {
    if (target) return target
    const { account } = await bufferQuery<{ account: { organizations: { id: string }[] } }>(
      apiKey,
      'query { account { organizations { id } } }',
    )
    const found: { organizationId: string; channelId: string; name: string }[] = []
    for (const org of account.organizations) {
      const { channels } = await bufferQuery<{ channels: { id: string; name: string; service: string; isQueuePaused: boolean }[] }>(
        apiKey,
        'query ($org: OrganizationId!) { channels(input: { organizationId: $org }) { id name service isQueuePaused } }',
        { org: org.id },
      )
      for (const c of channels) if (c.service === 'twitter') found.push({ organizationId: org.id, channelId: c.id, name: c.name })
    }
    const pick = channelIdEnv ? found.find((c) => c.channelId === channelIdEnv) : found.length === 1 ? found[0] : undefined
    if (!pick) {
      throw new Error(
        found.length === 0
          ? 'Buffer に X のチャンネルがつながっていません'
          : `Buffer の X のチャンネルを1つに決められません。BUFFER_CHANNEL_ID に次のどれかを設定してください: ${found.map((c) => `${c.name}=${c.channelId}`).join(' / ')}`,
      )
    }
    target = pick
    return pick
  }

  /** Buffer に X の投稿を作る。dueAt があればその時刻に予約、なければすぐ投稿。投稿の id を返す */
  async function create(
    text: string,
    article: Article,
    aiGenerated: boolean,
    dueAt?: Date,
    replyLink?: PostOptions['replyLink'],
  ): Promise<string> {
    const t = await resolveTarget()
    // 記事のサムネイルを添える（タイムラインで目に留まるように）。失敗しても画像なしで投稿する
    let assetId: string | null = null
    const image = thumbnailOf(article.slug)
    if (image) {
      try {
        assetId = await bufferUploadImage(apiKey, t.organizationId, image, `${article.slug}.jpg`)
      } catch (err) {
        console.warn(`  ⚠️  Buffer: サムネイルを上げられませんでした（画像なしで投稿します）: ${err instanceof Error ? err.message : err}`)
      }
    }
    const { createPost } = await bufferQuery<{ createPost: { post?: { id: string }; message?: string } }>(
      apiKey,
      `mutation ($input: CreatePostInput!) {
        createPost(input: $input) {
          ... on PostActionSuccess { post { id } }
          ... on MutationError { message }
        }
      }`,
      {
        input: replyLink
          ? bufferThreadInput(text, replyLink.url, t.channelId, assetId, aiGenerated, dueAt, replyLink.text)
          : bufferThreadInput(text, article.url || undefined, t.channelId, assetId, aiGenerated, dueAt),
      },
    )
    if (!createPost.post) throw new Error(`Buffer createPost: ${createPost.message ?? '不明なエラー'}`)
    return createPost.post.id
  }

  async function lookup(id: string) {
    const { post } = await bufferQuery<{ post: { status: string; externalLink: string | null; error: { message: string } | null } }>(
      apiKey,
      'query ($id: PostId!) { post(input: { id: $id }) { status externalLink error { message } } }',
      { id },
    )
    return { status: post.status, link: post.externalLink, error: post.error?.message ?? null }
  }

  return {
    name: 'X',
    check: (text) => {
      // 1投稿目はリンクを外した文、2投稿目はリンクの返信（短い）。長い方で判定する
      const lead = text.replace(/https?:\/\/\S+/g, '').trim()
      const w = xWeightedLength(lead)
      return w > X_MAX_WEIGHT ? `X の上限を超えています（${w}/${X_MAX_WEIGHT}）` : null
    },
    post: async (text, article, opts) => {
      // 投稿されるまで待って、X の投稿の URL を得る（最大およそ1分）
      const id = await create(text, article, opts?.aiGenerated ?? true, undefined, opts?.replyLink)
      for (const wait of [3, 5, 8, 12, 15, 20]) {
        await new Promise((r) => setTimeout(r, wait * 1000))
        const post = await lookup(id)
        if (post.status === 'sent') return post.link ?? `（Buffer の投稿 ${id}。X の URL は取得できず）`
        if (post.status === 'error') throw new Error(`Buffer から X への投稿に失敗: ${post.error ?? '理由不明'}`)
      }
      return `（Buffer の投稿 ${id}。送信待ちのまま。Buffer の画面で確認してください）`
    },
    schedule: (text, article, dueAt) => create(text, article, true, dueAt),
    scheduled: lookup,
    unschedule: async (id) => {
      await bufferQuery(apiKey, 'mutation ($id: PostId!) { deletePost(input: { id: $id }) { __typename } }', { id })
    },
  }
}

// ═══ 配信 ══════════════════════════════════════════════════════════════
const sleepSync = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * GitHub の一時的なエラー（GraphQL の "Something went wrong" など）で1回落ちても処理を止めないよう、gh を数回やり直す。
 * 12/15 は投稿後のコメントが一時エラーで落ち、配信Issueが「配信待ち」のまま残って次の実行で二重投稿になった
 */
export function ghRetry(run: () => string, waits = [5_000, 15_000]): string {
  for (let i = 0; ; i++) {
    try {
      return run()
    } catch (err) {
      if (i >= waits.length) throw err
      console.warn(`  ⚠️  gh が失敗したのでやり直します（${i + 1}回目）: ${err instanceof Error ? err.message.split('\n')[0] : err}`)
      sleepSync(waits[i])
    }
  }
}
const ghR = (args: string[]) => ghRetry(() => gh(args))
const commentR = (num: number, body: string) => ghRetry(() => (commentIssue(num, body), ''))

/** X を公開時刻に予約した印（配信Issueの本文に残す）。予約は公開の何分後か・何時間先まで予約するか */
const X_SCHEDULED_MARK = (id: string) => `<!-- x-scheduled: ${id} -->`
export const scheduledXId = (body: string) => body.match(/<!-- x-scheduled: ([a-f0-9]{24}) -->/)?.[1] ?? null
const SCHEDULE_DELAY_MS = 2 * 60 * 1000
const SCHEDULE_AHEAD_MS = 36 * 3600 * 1000

function parsePromo(body: string): { slug: string; text: string } | null {
  const slug = body.match(/\/articles\/([a-z0-9-]+)/)?.[1]
  const text = body.match(/```text\r?\n([\s\S]*?)\r?\n```/)?.[1]?.trim()
  return slug && text ? { slug, text } : null
}

/** 今日（日本時間）すでに配信した記事の本数 */
function postedToday(): number {
  const today = todayJST()
  const closed = ghJson<{ closedAt: string | null }[]>([
    'issue', 'list', '--state', 'closed', '--label', LABELS.posted, '--json', 'closedAt', '--limit', '50',
  ])
  return closed.filter(
    (i) => i.closedAt && new Date(new Date(i.closedAt).getTime() + 9 * 3600 * 1000).toISOString().startsWith(today),
  ).length
}

export function enabledChannels(): Channel[] {
  const channels: Channel[] = []
  const { BLUESKY_HANDLE, BLUESKY_APP_PASSWORD } = process.env
  if (BLUESKY_HANDLE && BLUESKY_APP_PASSWORD) channels.push(blueskyChannel(BLUESKY_HANDLE, BLUESKY_APP_PASSWORD))
  const xKeys = {
    apiKey: process.env.X_API_KEY ?? '',
    apiSecret: process.env.X_API_SECRET ?? '',
    token: process.env.X_ACCESS_TOKEN ?? '',
    tokenSecret: process.env.X_ACCESS_TOKEN_SECRET ?? '',
  }
  if (process.env.BUFFER_API_KEY) channels.push(bufferXChannel(process.env.BUFFER_API_KEY, process.env.BUFFER_CHANNEL_ID || undefined))
  else if (Object.values(xKeys).every(Boolean)) channels.push(xChannel(xKeys))
  return channels
}

async function main() {
  // BUFFER_CHECK=1: Buffer のキーとつながっている X のチャンネルを確かめるだけ（投稿しない）
  if (process.env.BUFFER_CHECK === '1') {
    const key = process.env.BUFFER_API_KEY
    if (!key) throw new Error('BUFFER_API_KEY が設定されていません')
    const { account } = await bufferQuery<{ account: { organizations: { id: string; name: string }[] } }>(key, 'query { account { organizations { id name } } }')
    for (const org of account.organizations) {
      const { channels } = await bufferQuery<{ channels: { id: string; name: string; service: string; isQueuePaused: boolean }[] }>(
        key,
        'query ($org: OrganizationId!) { channels(input: { organizationId: $org }) { id name service isQueuePaused } }',
        { org: org.id },
      )
      console.log(`組織 ${org.name}: ${channels.map((c) => `${c.service} @${c.name}（${c.id}${c.isQueuePaused ? '、一時停止中' : ''}）`).join(' / ') || 'チャンネルなし'}`)
      // 投稿の形（図＋リンクは返信）が通るかを、下書きで確かめてすぐ消す（X には出ない）
      const x = channels.find((c) => c.service === 'twitter' && (!process.env.BUFFER_CHANNEL_ID || c.id === process.env.BUFFER_CHANNEL_ID))
      const sample = fs.readdirSync(path.join(process.cwd(), 'public', 'images', 'thumbnails')).filter((f) => /^[a-z0-9-]+\.jpg$/.test(f) && !f.endsWith('-sq.jpg')).sort().pop()
      if (x && sample) {
        const slug = sample.replace(/\.jpg$/, '')
        const assetId = await bufferUploadImage(key, org.id, thumbnailOf(slug)!, sample)
        const input = { ...bufferThreadInput(`（下書きのテスト）\nhttps://sports-academia.com/articles/${slug}`, `https://sports-academia.com/articles/${slug}`, x.id, assetId), saveToDraft: true }
        const { createPost } = await bufferQuery<{ createPost: { post?: { id: string; status: string }; message?: string } }>(
          key,
          'mutation ($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }',
          { input },
        )
        if (!createPost.post) throw new Error(`下書きのテストに失敗: ${createPost.message ?? '不明なエラー'}`)
        console.log(`下書きのテスト: 作成 ${createPost.post.id}（${createPost.post.status}）。1投稿目に画像、返信に記事のリンク`)
        const del = await bufferQuery<{ deletePost: { __typename: string } }>(
          key,
          'mutation ($id: PostId!) { deletePost(input: { id: $id }) { __typename } }',
          { id: createPost.post.id },
        )
        console.log(`下書きのテスト: 削除 ${del.deletePost.__typename}`)
      }
    }
    return
  }
  const channels = enabledChannels()
  if (channels.length === 0 && !DRY_RUN) {
    console.log('📣 SNS の認証情報が未設定のため、自動投稿はスキップします')
    return
  }
  // X の API を直接使うときは費用がかかるので、既定は1日1本。Buffer 経由か Bluesky だけなら毎日の記事数まで（ワークフローで 4 を指定: NBA 3本 + NFL 1本）
  const usesX = channels.some((c) => c.name === 'X') && !process.env.BUFFER_API_KEY
  const dailyLimit = Math.max(0, parseInt(process.env.SOCIAL_DAILY_POST_LIMIT || (usesX ? '1' : '3'), 10))
  if (!DRY_RUN) ensureLabels()

  // 上限に達していても、これから公開される記事の X の予約（下）は続ける
  const remaining = dailyLimit - postedToday()
  if (remaining <= 0) console.log(`📣 本日の投稿上限（${dailyLimit}本）に達しています`)

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
  const promos = ghJson<PromoIssue[]>([
    'issue', 'list', '--state', 'open', '--label', LABELS.promo, '--json', 'number,title,body', '--limit', '30',
  ])

  // 公開時刻を過ぎたものを、公開が古い順に。これから公開されるものは X の予約の対象
  const ready: { issue: PromoIssue; text: string; article: Article; publishedAt: string }[] = []
  const upcoming: { issue: PromoIssue; text: string; article: Article; publishedAt: string }[] = []
  for (const issue of promos) {
    const promo = parsePromo(issue.body)
    if (!promo) {
      console.warn(`⚠️  #${issue.number}: 投稿文または記事URLが見つかりません`)
      continue
    }
    const { data } = await supabase
      .from('articles')
      .select('title, excerpt, published_at, published')
      .eq('slug', promo.slug)
      .maybeSingle()
    if (!data?.published || !data.published_at) continue
    const url = promo.text.match(/https?:\/\/\S+/)?.[0] ?? ''
    const item = { issue, text: promo.text, article: { title: data.title, excerpt: data.excerpt, url, slug: promo.slug }, publishedAt: data.published_at }
    ;(new Date(data.published_at) > new Date() ? upcoming : ready).push(item)
  }
  // 新しい記事の告知を先に、再告知はその日の枠が余ったときだけ（それぞれ公開が古い順）
  const isRe = (i: PromoIssue) => (i.body.includes(REPROMOTE_MARK) ? 1 : 0)
  ready.sort((a, b) => isRe(a.issue) - isRe(b.issue) || a.publishedAt.localeCompare(b.publishedAt))

  /**
   * 記事URLに流入元タグ（UTM）を付ける。GA4 で SNS ごとの流入を「直接」と分けて数えるため。
   * 記事はURLのパスで分かるので utm_campaign は付けない（Bluesky の300文字制限に収めるため短くする）
   */
  const withUtm = (url: string, channel: string): string => {
    if (!url) return url
    const u = new URL(url)
    u.searchParams.set('utm_source', channel.toLowerCase())
    u.searchParams.set('utm_medium', 'social')
    return u.toString()
  }
  const tagged = (text: string, article: Article, channel: string) => {
    const url = withUtm(article.url, channel)
    return { text: article.url ? text.split(article.url).join(url) : text, article: { ...article, url } }
  }

  const summary: string[] = [`### 📣 SNS 自動投稿（${channels.map((c) => c.name).join('・') || '投稿先なし'}）`]

  /**
   * X（Buffer 経由）は、これから公開される記事の告知を公開時刻ちょうどに予約しておく。
   * GitHub の定期実行（毎時）は間引かれて実際は3〜9時間おきにしか動かず、公開から告知まで数時間遅れていたため（2026-12）。
   * 予約した投稿の id は配信Issueの本文に印として残し、公開後の実行では X に投稿し直さず、予約の結果だけ確かめる
   */
  const xSched = channels.find((c) => c.schedule)
  if (xSched && !DRY_RUN) {
    for (const { issue, text, article, publishedAt } of upcoming) {
      if (scheduledXId(issue.body)) continue
      const dueAt = new Date(new Date(publishedAt).getTime() + SCHEDULE_DELAY_MS)
      if (dueAt.getTime() - Date.now() > SCHEDULE_AHEAD_MS) continue // 先すぎる予約はしない（記事の差し替えに備える）
      const t = tagged(text, article, xSched.name)
      if (xSched.check(t.text)) continue // 長すぎる文は、公開後の実行で「要確認」にする
      let id: string
      try {
        id = await xSched.schedule!(t.text, t.article, dueAt)
      } catch (err) {
        // 予約できなくても、公開後の実行でこれまでどおり投稿する
        console.warn(`⚠️  #${issue.number} X の予約に失敗（公開後に通常どおり投稿します）: ${err instanceof Error ? err.message : err}`)
        continue
      }
      try {
        withBodyFile(`${issue.body}\n\n${X_SCHEDULED_MARK(id)}`, (file) => ghR(['issue', 'edit', String(issue.number), '--body-file', file]))
        console.log(`🗓 #${issue.number} X を ${dueAt.toISOString()} に予約（Buffer ${id}）`)
        summary.push(`- 🗓 #${issue.number} X を予約: ${dueAt.toISOString()}（Buffer ${id}）`)
      } catch (err) {
        // 印を残せないと公開後に X へもう一度投稿してしまうので、予約を取り消す
        console.error(`❌ #${issue.number} 予約の記録に失敗したので、予約を取り消します: ${err instanceof Error ? err.message.split('\n')[0] : err}`)
        await xSched.unschedule!(id).catch((e) => {
          console.error(`❌ #${issue.number} 予約の取り消しにも失敗。Buffer の投稿 ${id} を手で消してください: ${e instanceof Error ? e.message : e}`)
          summary.push(`- ❌ #${issue.number} Buffer の予約 ${id} を手で消してください（記録も取り消しも失敗）`)
        })
        process.exitCode = 1
      }
    }
  }

  let postedNew = 0
  for (const { issue, text, article } of ready.slice(0, Math.max(0, remaining))) {
    const problems = channels.map((c) => c.check(tagged(text, article, c.name).text)).filter(Boolean) as string[]
    if (problems.length > 0) {
      const msg = `${problems.join(' / ')}。短くしてから \`${LABELS.promo}\` を付け直してください。`
      console.warn(`⚠️  #${issue.number}: ${msg}`)
      if (!DRY_RUN) {
        commentIssue(issue.number, `📣 **自動投稿できませんでした**\n\n${msg}`)
        gh(['issue', 'edit', String(issue.number), '--remove-label', LABELS.promo, '--add-label', LABELS.needsHuman])
      }
      continue
    }

    if (DRY_RUN) {
      const img = thumbnailOf(article.slug)
      console.log(`\n[DRY RUN] #${issue.number}（${graphemes(text)}文字 / X換算 ${xWeightedLength(text)} / サムネイル ${img ? `あり ${Math.round(img.length / 1024)}KB` : 'なし'}）\n${text}`)
      summary.push(`- [DRY RUN] #${issue.number} ${issue.title}`)
      continue
    }

    // 投稿の前に「配信待ち」を外して「要確認」にしておく（予約）。投稿のあとの処理が落ちても、次の実行で同じ記事を二重に投稿しない
    try {
      ghR(['issue', 'edit', String(issue.number), '--remove-label', LABELS.promo, '--add-label', LABELS.needsHuman])
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err)
      console.error(`❌ #${issue.number} 配信Issueのラベルを変えられないので、投稿せずに次の実行に回します: ${msg}`)
      summary.push(`- ⏭ #${issue.number} ラベルを変えられず投稿を見送り（次の実行で再挑戦）`)
      process.exitCode = 1
      continue
    }

    const results: string[] = []
    const errors: string[] = []
    const xId = scheduledXId(issue.body)
    for (const channel of channels) {
      try {
        // 公開時刻に予約済みなら投稿し直さず、予約の結果を確かめる
        if (xId && channel.scheduled) {
          const r = await channel.scheduled(xId)
          if (r.status === 'error') throw new Error(`予約した投稿が失敗（Buffer ${xId}）: ${r.error ?? '理由不明'}`)
          results.push(`${channel.name}: ${r.status === 'sent' ? (r.link ?? `Buffer ${xId}`) : `予約済み（Buffer ${xId}、${r.status}）`}`)
          continue
        }
        const t = tagged(text, article, channel.name)
        results.push(`${channel.name}: ${await channel.post(t.text, t.article)}`)
      } catch (err) {
        errors.push(`${channel.name}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    errors.forEach((e) => console.error(`❌ #${issue.number} ${e}`))
    results.forEach((r) => console.log(`📣 #${issue.number} ${r}`))
    if (results.length > 0 && !issue.body.includes(REPROMOTE_MARK)) postedNew++

    // ここから先が落ちても、Issue は「要確認」のまま残る（再投稿はされない）。残りの配信は続ける
    try {
      if (errors.length === 0) {
        commentR(issue.number, `📣 **投稿しました**\n\n${results.map((r) => `- ${r}`).join('\n')}`)
        ghR(['issue', 'edit', String(issue.number), '--remove-label', LABELS.needsHuman, '--add-label', LABELS.posted])
        ghR(['issue', 'close', String(issue.number), '--reason', 'completed'])
        summary.push(`- #${issue.number} ${issue.title}\n${results.map((r) => `  - ${r}`).join('\n')}`)
      } else {
        // 一部だけ成功した場合も、二重投稿を避けるため再試行はしない（ラベルは投稿前に「要確認」にしてある）
        commentR(
          issue.number,
          [
            '📣 **自動投稿に失敗しました**',
            ...(results.length ? ['', '成功:', ...results.map((r) => `- ${r}`)] : []),
            '',
            '失敗:',
            '```',
            ...errors,
            '```',
            '',
            `直したら \`${LABELS.promo}\` を付け直すと再挑戦します（成功済みの投稿先にも再投稿されるので、その場合は手動で投稿してください）。`,
          ].join('\n'),
        )
        summary.push(`- ❌ #${issue.number} ${errors.join(' / ')}`)
        process.exitCode = 1 // 失敗を通知で気づけるようにする
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.split('\n')[0] : String(err)
      console.error(`❌ #${issue.number} 投稿のあとの記録に失敗（Issue は「要確認」のまま、再投稿はしません）: ${msg}`)
      summary.push(
        `- ⚠️ #${issue.number} 投稿のあとの記録に失敗（「要確認」のまま）\n${[...results, ...errors].map((r) => `  - ${r}`).join('\n')}`,
      )
      process.exitCode = 1
    }
  }
  // 新しい記事の告知を投稿した（＝記事が公開された）ことを、続くステップ（サイトマップの再送信）に伝える
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `posted_new=${postedNew}\n`)
  if (summary.length === 1) summary.push(`- 投稿対象なし（公開済みの配信待ち ${ready.length}件 / 本日の残り枠 ${remaining}本）`)
  appendSummary(summary.join('\n'))
}

// 試合速報（game-flash.ts）が投稿先の部品を読み込むときは、配信の処理を動かさない
if (path.basename(process.argv[1] ?? '').startsWith('social')) {
  main().catch((err) => {
    console.error('❌ SNS 自動投稿:', err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
