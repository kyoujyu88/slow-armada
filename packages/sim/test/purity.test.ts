import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 核の決定性を崩しやすい API が src に入っていないかを見張る。
 * 文字列で探すだけの簡単な見張りなので、意図して使う場合はこの一覧を見直す。
 */
const FORBIDDEN = [
  "Math.random",
  "Date.now",
  "new Date",
  "performance.now",
  "setTimeout",
  "setInterval",
  "Math.sin",
  "Math.cos",
  "Math.tan",
  "Math.atan",
  "Math.exp",
  "Math.log",
  "Math.pow",
];

describe("シミュレーション核の約束", () => {
  const srcDir = join(import.meta.dirname, "..", "src");
  const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));

  it.each(files)("%s は決定性を崩す API を使わない", (file) => {
    // 説明のコメントで名前を出すのはよいので、コメントを除いてから探す
    const text = readFileSync(join(srcDir, file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    for (const word of FORBIDDEN) {
      expect(text.includes(word), `${file} に ${word} がある`).toBe(false);
    }
  });
});
