/**
 * 仮置きの値（PLACEHOLDER）。
 *
 * 仕様書のたたき台で未決の数値・名前は、ここにまとめて置く。
 * どれも土台を動かすためだけの仮の値で、ゲームとして決めたものではない。
 * 決まったものから、正式な設定（宇宙作成時の設定など）へ移していく。
 */
export const PLACEHOLDER = {
  /** 1秒あたりの刻み数（仮）。具体的な速さは宇宙作成時に選ぶ予定で未決。 */
  ticksPerSecond: 10,
  /** 星系の数（仮）。宇宙の規模の幅と初期値は未決。 */
  systemCount: 12,
  /** 勢力の数（仮）。 */
  factionCount: 2,
  /** 1勢力あたりの艦隊の数（仮）。艦隊数の上限は未決。 */
  fleetsPerFaction: 2,
  /** 1艦隊の隻数（仮）。仕様では「5隻前後」で、上限は未決。 */
  shipsPerFleet: 5,
  /** 宇宙の広さ（仮、内部単位）。正方形の一辺。 */
  universeSize: 1000,
  /** 星系どうしの最低距離（仮、内部単位）。 */
  minSystemDistance: 120,
  /** 通常移動の速さ（仮、内部単位/刻み）。ハイパーレーンとの速さの差は未決。 */
  normalSpeedPerTick: 2,
  /** 1星系から張るハイパーレーンの数（仮）。レーンの作り方は未決。 */
  hyperlanesPerSystem: 2,
} as const;

/** 星系の仮の名前。世界観・名前は未決のため番号だけにしている。 */
export function placeholderSystemName(index: number): string {
  return `星系-${String(index + 1).padStart(2, "0")}`;
}

/** 勢力の仮の名前。世界観・勢力は未決。 */
export function placeholderFactionName(index: number): string {
  return `勢力${String.fromCharCode(65 + index)}`;
}
