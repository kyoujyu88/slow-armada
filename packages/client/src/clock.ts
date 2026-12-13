/**
 * シミュレーションの時計。画面の描画とは別に、核を一定の刻みで進める回数を決める。
 *
 * - 止める・再開する、速さを変える（1倍・2倍・4倍など）ができる。
 * - 止めている間とタブが裏にある間は時間を数えない（戻ったときに一気に進めない）。
 * - 1回の描画で進める刻みには上限があるが、上限を超えた分は捨てずに次の描画へ持ち越す。
 *   重い場面で時間が勝手に縮むと、同じ操作でも結果が変わってしまうため。
 * - 持ち越しがたまりすぎたとき（とても遅いPCなど）は、上限まで持ち越して残りは数えない。
 *   そのときは lostMs に記録して、画面で分かるようにする。
 */
export class SimClock {
  private carry = 0;
  private last: number | null = null;
  private pausedByUser = false;
  private hidden = false;
  speed = 1;
  /** 数えなかった時間の合計（ミリ秒）。ふだんは 0 のまま。 */
  lostMs = 0;

  constructor(
    private readonly tickMs: number,
    private readonly maxStepsPerFrame = 20,
    private readonly maxCarryMs = 5000,
  ) {}

  get paused(): boolean {
    return this.pausedByUser || this.hidden;
  }

  get userPaused(): boolean {
    return this.pausedByUser;
  }

  togglePause(): void {
    this.pausedByUser = !this.pausedByUser;
    this.last = null;
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.last = null;
  }

  /** 描画のたびに今の時刻を渡す。戻り値は、この描画で核を進める刻みの数。 */
  advance(now: number): number {
    if (this.paused) {
      this.last = null;
      return 0;
    }
    if (this.last !== null) this.carry += (now - this.last) * this.speed;
    this.last = now;
    if (this.carry > this.maxCarryMs) {
      this.lostMs += this.carry - this.maxCarryMs;
      this.carry = this.maxCarryMs;
    }
    const steps = Math.min(Math.floor(this.carry / this.tickMs), this.maxStepsPerFrame);
    this.carry -= steps * this.tickMs;
    return steps;
  }

  /** 前の刻みと次の刻みのあいだのどこにいるか（0〜1）。見た目を滑らかにするためだけに使う。 */
  get alpha(): number {
    return Math.min(this.carry / this.tickMs, 1);
  }
}
