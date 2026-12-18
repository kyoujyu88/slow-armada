/**
 * 仮置きの値（PLACEHOLDER）。
 *
 * 仕様書で「テストプレイで決める」「未決」となっている数値・名前は、ここにまとめて置く。
 * どれも最初に遊べる形を動かすための仮の値で、ゲームとして決めたものではない。
 * 決まったものから、正式な設定（宇宙作成時の設定など）へ移していく。
 */
export const PLACEHOLDER = {
  /** 1秒あたりの刻み数（仮）。具体的な速さは宇宙作成時に選ぶ予定で未決。 */
  ticksPerSecond: 10,
  /** 星系の数（仮）。最初の範囲は「10個くらい」。 */
  systemCount: 10,
  /** 勢力の数（仮）。最初の範囲は人間1とAI1。 */
  factionCount: 2,
  /** 1勢力あたりの艦隊の数（仮）。最初の範囲は2艦隊。 */
  fleetsPerFaction: 2,
  /** 1艦隊の隻数（仮）。仕様では「5隻前後」で、上限は未決。 */
  shipsPerFleet: 5,
  /** 宇宙の広さ（仮、内部単位）。正方形の一辺。 */
  universeSize: 1000,
  /** 星系どうしの最低距離（仮、内部単位）。 */
  minSystemDistance: 140,
  /** 1星系から近道として張るハイパーレーンの数（仮）。骨組みのレーンとは別に足す。 */
  shortcutLanesPerSystem: 1,

  /** 通常航行の速さ（仮、内部単位/刻み）。 */
  normalSpeedPerTick: 1.25,
  /** レーンの両端では誘導を受けて従来の速さで進む。 */
  gateSpeedPerTick: 2,
  /** ハイパーレーンの速さ（仮、内部単位/刻み）。通常航行との差はテストプレイで決める。 */
  laneSpeedPerTick: 8,
  /** 自力跳躍。近距離では準備不要のレーン、長距離では直通の跳躍が有利。 */
  jumpChargeTicks: 80,
  jumpSpeedPerTick: 3.75,
  jamTicks: 50,
  tacticTicks: 80,
  cooldownTicks: 300,
  salvoPower: 1.6,
  shieldDamage: 0.35,
  garrisonDamage: 0.9,
  /** 撤退で使う超空間航行の速さ（仮、内部単位/刻み）。 */
  hyperspaceSpeedPerTick: 10,
  /** レーンの出口（星系の直前の施設）から星系までの距離（仮）。ここは通常航行で進む。 */
  gateDistance: 45,

  /** 撃ち合いが始まる距離（仮）。 */
  engageRange: 60,
  /** 1隻の耐久（仮）。 */
  shipHp: 300,
  /** 1隻が1刻みに与える損害（仮）。 */
  damagePerShipPerTick: 1,
  /** 撤退のための刻み数（仮）。仕様では「一定時間」で、長さはテストプレイで決める。 */
  retreatChargeTicks: 100,
  /** 星系を奪うのにとどまる刻み数（仮）。テストプレイで決める。 */
  captureTicks: 150,

  /** 暗礁宙域の数（仮）。 */
  reefCount: 2,
  /** 暗黒空間の数（仮）。 */
  darkCount: 1,
  /** 宙域嵐の数（仮）。 */
  stormCount: 1,
  /** 宙域の半径の最小と最大（仮）。 */
  hazardRadiusMin: 80,
  hazardRadiusMax: 140,
  /** 暗礁宙域の中で通常航行の速さに掛ける割合（仮）。 */
  reefSpeedFactor: 0.5,
  /** 暗黒空間で見える距離（仮）。 */
  darkVisionRange: 80,
  /** 宙域嵐の周期と、そのうちレーンが止まる刻み数（仮）。 */
  stormPeriodTicks: 400,
  stormClosedTicks: 150,
} as const;

/** 星系の仮の名前。試遊時に位置を覚えやすいように付けた仮称。 */
export function placeholderSystemName(index: number): string {
  return (
    [
      "ソレイユ",
      "リゲル",
      "スピカ",
      "ミラ",
      "アルタイル",
      "ベガ",
      "カペラ",
      "デネブ",
      "シリウス",
      "アンタレス",
      "アトラス",
      "ポラリス",
      "レグルス",
      "ミモザ",
      "フォボス",
      "エリス",
    ][index] ?? `星系-${String(index + 1).padStart(2, "0")}`
  );
}

/** 勢力の仮の名前。世界観・勢力は未決。 */
export function placeholderFactionName(index: number): string {
  return ["連邦", "帝国"][index] ?? `勢力${String.fromCharCode(65 + index)}`;
}
