/**
 * 作品型の図（:::viz 名前 の1行で記事に埋め込む）
 *
 * データは GitHub Actions が毎日集計して data/viz/ にコミットし、記事ページはそれを描く。
 * 図版デスクは、記事の主題に合うときだけ、この一覧から選んで本文に1行入れる。
 */
export const VIZ_LINE = /^:::viz[ \t]+([a-z0-9-]+)[ \t]*$/gm

export const VIZ_CATALOG: Record<string, { what: string; useWhen: string }> = {
  'scoring-clock': {
    what: '時計図: 今季の全得点を、試合の48分のどの時刻に入ったか（15秒ごと）で時計の上に積み上げた図',
    useWhen: '得点が入る時間帯、クォーター終盤の攻め方（2-for-1、ブザービーター、ファウルゲーム）が主題のとき',
  },
  'decided-at': {
    what: '試合はいつ決まるか: 1点＝1試合。勝ったチームが、その後一度もリードを譲らなかった時刻（試合の48分＋延長）に点を積んだ図',
    useWhen: '接戦、逆転、終盤の勝負強さ、「何点差なら安全か」、試合の決まり方が主題のとき',
  },
  'comeback-map': {
    what: '逆転マップ: 第4Qの残り時間（12分〜1分）× 追っている点差のマスに、追っていた側が最後に勝った割合を色の濃さで示した表形式の図',
    useWhen: '逆転の確率、「何点差・残り何分なら安全か」、終盤の追い上げ、ゲームを諦める（主力を下げる）判断が主題のとき',
  },
  'possession-outcomes': {
    what: '全ポゼッションの行方: 今季の1回1回の攻撃が、2P成功・3P成功・フリースロー・シュート失敗・ターンオーバーのどれで終わったかの割合を棒で並べた図',
    useWhen: '攻撃の効率、1回の攻撃の価値、ターンオーバーの重さ、「攻撃の半分は0点で終わる」といった攻撃全体の姿が主題のとき',
  },
  'late-down3': {
    what: '3点差を追う残り35秒: 残り秒数の帯ごとに、追う側（3点を狙うか早く2点か）と守る側（わざとファウルするか）の手で、追う側が負けなかった割合を比べた図',
    useWhen: '終盤の3点差の戦い方、「早く2点か3点か」「3点リードでファウルするか」、終盤の采配の正解が主題のとき',
  },
  'threes-map': {
    what: '3Pの勝率マップ: 横＝3P試投数の差（相手より何本多く打ったか）、縦＝3P成功率の差のマスに、勝率を色の濃さで示した図（2023-24〜今季）',
    useWhen: '3Pの本数と勝敗、「3Pを多く打てば勝てるか」、3P全盛の是非、シュートの効率が主題のとき',
  },
  'team-threes-scatter': {
    what: 'チームごとの3P散布図: 1点＝1チームの1シーズン。上＝3P試投数 × 3P成功率（色＝勝率）、下＝3P成功数 × 勝率（2023-24〜今季）',
    useWhen: 'チームの3Pの戦い方（本数型か確率型か）、3Pと勝率の関係、特定チームの3Pの位置づけが主題のとき',
  },
}

/** 一覧にない :::viz 行を本文から取り除く */
export function removeUnknownViz(body: string): { body: string; removed: string[] } {
  const removed: string[] = []
  const cleaned = body.replace(VIZ_LINE, (line, name: string) => {
    if (VIZ_CATALOG[name]) return line
    removed.push(name)
    return ''
  })
  return { body: cleaned, removed }
}
