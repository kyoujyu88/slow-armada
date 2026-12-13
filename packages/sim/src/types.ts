/** 勢力・星系・艦隊・宙域の識別子。並び順を決めやすいよう整数にしている。 */
export type FactionId = number;
export type SystemId = number;
export type FleetId = number;
export type HazardId = number;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Faction {
  id: FactionId;
  name: string;
  /** 母星系。奪われることもある（仕様: 本拠地も奪える）。 */
  home: SystemId;
  /** 艦隊がすべて沈んだら true（殲滅された）。 */
  defeated: boolean;
}

/** 星系を奪っている途中の様子。 */
export interface CaptureProgress {
  faction: FactionId;
  /** とどまった刻み数。PLACEHOLDER.captureTicks に届いたら持ち主が変わる。 */
  ticks: number;
}

export interface StarSystem {
  id: SystemId;
  name: string;
  position: Vec2;
  /** 持ち主の勢力。だれのものでもないときは null。 */
  owner: FactionId | null;
  capture: CaptureProgress | null;
}

/** 星系どうしをつなぐハイパーレーン（a < b で持つ）。 */
export interface Hyperlane {
  a: SystemId;
  b: SystemId;
}

/**
 * 航行をじゃまする宙域（2026-12-13 仮決め、あとで教授が見直す）。
 * - reef: 暗礁宙域。中では通常航行が遅い。超空間航行で中へ出られない。
 * - dark: 暗黒空間。中は近くまで来ないと見えない。中では超空間航行に入れない。
 * - storm: 宙域嵐。重なるレーンが決まった間隔で止まる。
 */
export type HazardKind = "reef" | "dark" | "storm";

export interface Hazard {
  id: HazardId;
  kind: HazardKind;
  center: Vec2;
  radius: number;
  /** 宙域嵐の周期のずれ（刻み）。嵐ごとに止まる時期をずらす。ほかの宙域では 0。 */
  phase: number;
}

/** 移動の1区間。lane は「レーンで出口まで → 通常航行で星系まで」。 */
export interface Leg {
  from: SystemId | null;
  to: SystemId;
  via: "normal" | "lane";
  /** lane の区間で、レーンに入ったかどうか。入る前は嵐で止まっていれば待つ。 */
  started: boolean;
}

export type FleetOrder =
  | { kind: "idle" }
  | { kind: "move"; target: SystemId; mode: "normal" | "lane"; legs: Leg[] };

/** 撤退の様子。charging はための最中、hyperspace は超空間を移動中。 */
export type RetreatState =
  | { phase: "charging"; remaining: number }
  | { phase: "hyperspace"; target: SystemId };

export interface Fleet {
  id: FleetId;
  owner: FactionId;
  /** 隻数。耐久の合計から計算する（艦種は1種類だけ）。 */
  ships: number;
  /** 耐久の合計。0 になったら沈む。 */
  hp: number;
  position: Vec2;
  /** いる星系。移動中は null。 */
  atSystem: SystemId | null;
  order: FleetOrder;
  /** 撃ち合っている最中か（直近の刻みの結果）。 */
  inCombat: boolean;
  retreat: RetreatState | null;
  destroyed: boolean;
}

export interface UniverseConfig {
  seed: number;
  systemCount: number;
  factionCount: number;
  fleetsPerFaction: number;
  shipsPerFleet: number;
  /** 宙域を置くかどうか。テストで宙域なしの宇宙を作るときに false にする。 */
  hazards: boolean;
}

export interface MatchResult {
  /** 勝った勢力。同時に全滅したときは null（引き分け）。 */
  winner: FactionId | null;
  tick: number;
}

/**
 * シミュレーションの状態すべて。
 * 素のデータだけで作り、JSON にしてそのまま保存・復元できる形にしておく。
 */
export interface WorldState {
  tick: number;
  rng: { seed: number };
  factions: Faction[];
  systems: StarSystem[];
  hyperlanes: Hyperlane[];
  hazards: Hazard[];
  fleets: Fleet[];
  /** 決着したら入る。決着後は刻みだけ進み、ほかは変わらない。 */
  result: MatchResult | null;
}

/** 外（画面・AI・サーバー）から核に渡す命令。 */
export type Command =
  /** 星系へ向かう。mode は通常航行かハイパーレーン。 */
  | { type: "moveFleet"; fleetId: FleetId; target: SystemId; mode: "normal" | "lane" }
  /** 待機。移動をやめてその場にとどまる。 */
  | { type: "hold"; fleetId: FleetId }
  /** 撤退。超空間航行のためを始める。 */
  | { type: "retreat"; fleetId: FleetId };

/** どの勢力が出した命令か。 */
export interface IssuedCommand {
  faction: FactionId;
  command: Command;
}
