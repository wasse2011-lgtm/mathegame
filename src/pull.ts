/**
 * スクロールの はし（上・下）で、さらに 引っぱった量を はかる。
 *
 * みちの地図で「下まで送って、もっと引っぱると つぎの せかいへ」に使う（main.ts）。
 * ここは はかるだけで、見た目と 行き先は 呼びだし側が決める。
 *
 * - 指（touch）で はかる。pointer は、ブラウザが スクロールと決めた時点で pointercancel が来て
 *   止まる。touchmove は スクロール中も 届きつづける（shop.ts の スワイプと 同じ理由）
 * - listener は passive。preventDefault で 止めると、ふつうの スクロールまで 重くなる。
 *   はしから先へは ブラウザは 何も動かさないので、止めなくても ぶつからない
 *   （iOS の はねかえりは CSS の overscroll-behavior-y: none で 止めておく）
 * - いきおい（慣性）だけで はしに着いたときは 何も起きない。指が のっているあいだだけ 数える
 */

/** 1 = 下のはしから 先へ（つぎ）、-1 = 上のはしから 先へ（まえ） */
export type PullDir = 1 | -1;

/** 指で これだけ（px）引っぱったら「はなすと いく」 */
export const PULL_GO = 110;
/** 地図の とちゅうから 送ってきて はしに着いたときは、ここまでは 数えない（いきおい余って うつらないように） */
const RUN_UP = 48;
/** よこ送りか たて送りかを 決めるまでの うごき（px） */
const AXIS_SLOP = 8;
/** はしに いると みなす ゆとり（px）。拡大率によって scrollTop が 小数になる */
const EDGE = 2;
/** ホイールは 1目もりが 100 ほどと 大きい。3目もりで うつる くらいに ちぢめる */
const WHEEL_RATE = 0.4;
/** ホイールが これだけ（ms）止まったら、つぎは 新しい ひと送り */
const WHEEL_GAP = 160;
/** ホイールが これだけ（ms）止まったら、引っぱりを もどす */
const WHEEL_IDLE = 420;

export interface PullHandlers {
  /** その向きに 引っぱれるか（となりが 無い・うつっている途中なら false） */
  can(dir: PullDir): boolean;
  /** 引っぱっている。amount は 指の うごいた量（px） */
  move(dir: PullDir, amount: number): void;
  /** 指を はなした（ホイールは PULL_GO に とどいた時点） */
  release(dir: PullDir, amount: number): void;
  /** 引っぱるのを やめた（もどした・よそから 止められた） */
  cancel(): void;
}

/** @returns いまの 引っぱりを 無かったことにする関数（指が のっていても、つぎに ふれるまで 数えない） */
export function watchPull(box: HTMLElement, h: PullHandlers): () => void {
  let id: number | null = null;
  let x0 = 0;
  let y0 = 0;
  let lastY = 0;
  let axis: '' | 'x' | 'y' = '';
  /** 向きごとの、まだ 数えない のこり（ふれたときに その はしに いれば 0） */
  const runUp = { 1: 0, [-1]: 0 } as Record<PullDir, number>;
  let dir: PullDir = 1;
  let amount = 0;
  let wheelAt = -Infinity;
  let wheelDir = 0;
  let wheelLive = false;
  let wheelTimer = 0;

  const atEdge = (d: PullDir): boolean =>
    d > 0 ? box.scrollTop >= box.scrollHeight - box.clientHeight - EDGE : box.scrollTop <= EDGE;

  const stop = (): void => {
    const was = amount > 0;
    amount = 0;
    if (was) h.cancel();
  };

  /** d は 進む向きを 正にした うごき（指なら 上へ はらうと 正） */
  const add = (d: number): void => {
    if (!d) return;
    if (amount > 0) {
      // もどすときは 2倍で へらす。地図も いっしょに 逆へ送られるので、すぐ 手ごたえが 消えるほうが 自然
      const step = d * dir;
      amount = Math.max(0, amount + (step > 0 ? step : step * 2));
      if (amount > 0) h.move(dir, amount);
      else h.cancel();
      return;
    }
    const to: PullDir = d > 0 ? 1 : -1;
    if (!atEdge(to) || !h.can(to)) return;
    const step = Math.abs(d);
    const cut = Math.min(runUp[to], step);
    runUp[to] -= cut;
    if (step - cut <= 0) return;
    dir = to;
    amount = step - cut;
    h.move(dir, amount);
  };

  box.addEventListener('touchstart', (e) => {
    // もう 引っぱっている指が あるあいだは、2本目を 見ない。のっているだけの指（iPad を持つ 親指）なら、
    // あとから ふれた指に のりかえる
    if (id !== null && axis && Array.from(e.touches).some((t) => t.identifier === id)) return;
    const t = e.changedTouches[0];
    stop();
    id = t.identifier;
    x0 = t.clientX;
    y0 = lastY = t.clientY;
    axis = '';
    for (const d of [1, -1] as const) runUp[d] = atEdge(d) ? 0 : RUN_UP;
  }, { passive: true });

  box.addEventListener('touchmove', (e) => {
    const t = Array.from(e.changedTouches).find((c) => c.identifier === id);
    if (!t) return;
    if (!axis) {
      const dx = Math.abs(t.clientX - x0);
      const dy = Math.abs(t.clientY - y0);
      if (Math.max(dx, dy) < AXIS_SLOP) return;
      // よこは むずかしさの列を 送る操作。ななめに ずれても 引っぱりに しない
      axis = dy > dx ? 'y' : 'x';
    }
    if (axis === 'x') return;
    const d = lastY - t.clientY;
    lastY = t.clientY;
    add(d);
  }, { passive: true });

  box.addEventListener('touchend', (e) => {
    if (!Array.from(e.changedTouches).some((t) => t.identifier === id)) return;
    id = null;
    const got = amount;
    amount = 0;
    if (got > 0) h.release(dir, got);
  }, { passive: true });

  box.addEventListener('touchcancel', (e) => {
    if (!Array.from(e.changedTouches).some((t) => t.identifier === id)) return;
    id = null;
    stop();
  }, { passive: true });

  // マウス・トラックパッド（パソコン、iPad の キーボードカバー）。「はなす」が無いので、とどいた時点で うつる
  box.addEventListener('wheel', (e) => {
    if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    const d = e.deltaY * (e.deltaMode === 1 ? 33 : 1) * WHEEL_RATE;
    const to = Math.sign(d) as PullDir;
    // ひと送りの はじめに はしに いたときだけ 数える。はしまで送った いきおいの 続きでは うつらない
    if (e.timeStamp - wheelAt > WHEEL_GAP || to !== wheelDir) wheelLive = amount > 0 || atEdge(to);
    wheelAt = e.timeStamp;
    wheelDir = to;
    if (!wheelLive || id !== null) return;
    runUp[to] = 0;
    add(d);
    clearTimeout(wheelTimer);
    if (amount >= PULL_GO) {
      const got = amount;
      amount = 0;
      wheelLive = false;
      h.release(dir, got);
    } else if (amount > 0) {
      wheelTimer = window.setTimeout(() => { if (id === null) stop(); }, WHEEL_IDLE);
    }
  }, { passive: true });

  return () => {
    clearTimeout(wheelTimer);
    id = null;
    wheelLive = false;
    stop();
  };
}
