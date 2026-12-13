import { describe, expect, it } from "vitest";
import { SimClock } from "../src/clock.js";

describe("シミュレーションの時計", () => {
  it("経った時間に合わせて刻みを進める", () => {
    const c = new SimClock(100);
    expect(c.advance(0)).toBe(0);
    expect(c.advance(250)).toBe(2);
    expect(c.advance(300)).toBe(1); // 持ち越した 50 と合わせて 100
  });

  it("1回の上限を超えた分は捨てずに次へ持ち越す", () => {
    const c = new SimClock(100, 5);
    c.advance(0);
    expect(c.advance(1000)).toBe(5);
    expect(c.advance(1000)).toBe(5);
    expect(c.advance(1000)).toBe(0);
    expect(c.lostMs).toBe(0);
  });

  it("止めている間とタブが裏にある間は数えない", () => {
    const c = new SimClock(100);
    c.advance(0);
    c.togglePause();
    expect(c.advance(5000)).toBe(0);
    c.togglePause();
    expect(c.advance(6000)).toBe(0); // 再開した時点から数え直す
    expect(c.advance(6100)).toBe(1);
    c.setHidden(true);
    expect(c.advance(60000)).toBe(0);
    c.setHidden(false);
    expect(c.advance(70000)).toBe(0);
    expect(c.advance(70100)).toBe(1);
  });

  it("速さを上げると、同じ時間でたくさん進む", () => {
    const c = new SimClock(100);
    c.speed = 4;
    c.advance(0);
    expect(c.advance(100)).toBe(4);
  });

  it("たまりすぎた分は上限まで持ち越し、残りは数えなかった時間として記録する", () => {
    const c = new SimClock(100, 10, 2000);
    c.advance(0);
    expect(c.advance(10000)).toBe(10);
    expect(c.lostMs).toBe(8000);
  });
});
