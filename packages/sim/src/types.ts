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

export type StarClass = "M" | "K" | "G" | "F" | "A" | "B";
export type Planet =
  | { kind: "habitable"; surface: "ocean" | "forest" | "archipelago" }
  | { kind: "resource"; surface: "desert" | "ammonia" | "ice" | "volcanic" | "gas" | "rock" };

export interface StarSystem {
  star: StarClass;
  planets: Planet[];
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

export type TravelMode = "normal" | "lane" | "jump";
export type Opponent = "balanced" | "trade" | "strike";
export type Victory = "annihilation" | "score";
export type Facility = "industry" | "trade" | "lab" | "dock" | "jammer";
export interface BuildOrder {
  faction: FactionId;
  systemId: SystemId;
  facility: Facility;
}
export type ResearchField = "drive" | "defense" | "commerce";
export interface ResearchOrder {
  faction: FactionId;
  field: ResearchField;
}
export interface Development {
  facility: Facility | null;
  project: { facility: Facility; remaining: number } | null;
}
export interface Points {
  economy: number;
  trade: number;
  research: number;
}
export interface Campaign {
  opponent?: Opponent;
  victory: Victory;
  goal: number;
  capacity: number;
  accounts: { credits: number; points: Points; field?: ResearchField }[];
  colonies: Development[];
}

/** 移動の1区間。lane は「通常航行で入口へ → レーンで出口まで → 通常航行で星系まで」。 */
export interface Leg {
  from: SystemId | null;
  to: SystemId;
  via: TravelMode;
  charge?: number;
  totalCharge?: number;
  /** キャンペーンでは出発側の施設までも通常航行。 */
  approaching?: boolean;
  /** lane の区間で、レーンに入ったかどうか。入る前は嵐で止まっていれば待つ。 */
  started: boolean;
}

export type FleetOrder =
  | { kind: "idle" }
  | { kind: "sail"; point: Vec2; waypoints?: Vec2[] }
  | { kind: "move"; target: SystemId; mode: TravelMode; legs: Leg[]; waypoints?: Vec2[] };

/** 撤退の様子。charging はための最中、hyperspace は超空間を移動中。 */
export type RetreatState = { phase: "charging"; remaining: number } | { phase: "hyperspace"; target: SystemId };

export type Tactic = "salvo" | "shield";
/** 作戦座標を原点とする個艦の戦闘位置。速度の単位は1刻みあたりの移動量。 */
export interface Maneuver extends Vec2 {
  vx: number;
  vy: number;
  since: number;
  enemy: FleetId;
  target: number | null;
}

/** 配列の添字が艦番号。撃沈から補充まで欠番を保ち、別の艦を入れ替えない。 */
export interface Ship {
  hp: number;
  motion: Maneuver | null;
}

export interface Fleet {
  units: Ship[];
  /** 失った艦を造船所で建造中。出港すると進捗を破棄する。 */
  refit?: { systemId: SystemId; ticks: number };
  id: FleetId;
  owner: FactionId;
  /** 生きている艦の数。個別耐久の集計値。 */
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
  /** ジャマーからの復旧までの刻み。 */
  disabled?: number;
  tactic?: { kind: Tactic; until: number; ready: number };
}

export interface UniverseConfig {
  seed: number;
  systemCount: number;
  factionCount: number;
  fleetsPerFaction: number;
  shipsPerFleet: number;
  /** 宙域を置くかどうか。テストで宙域なしの宇宙を作るときに false にする。 */
  hazards: boolean;
  /** 指定時は内政を有効にする。未指定は従来の艦隊戦のみ。 */
  victory?: Victory;
  opponent?: Opponent;
  goal?: number;
  map?: "frontier" | "random";
}

export interface MatchResult {
  by?: Victory;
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
  campaign?: Campaign;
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
  | { type: "tactic"; fleetId: FleetId; tactic: Tactic }
  | { type: "sail"; fleetId: FleetId; point: Vec2; waypoints?: Vec2[] }
  /** 星系へ向かう。 */
  | { type: "moveFleet"; fleetId: FleetId; target: SystemId; mode: TravelMode; waypoints?: Vec2[] }
  /** 待機。移動をやめてその場にとどまる。 */
  | { type: "hold"; fleetId: FleetId }
  /** 撤退。超空間航行のためを始める。 */
  | { type: "retreat"; fleetId: FleetId };

/** どの勢力が出した命令か。 */
export interface IssuedCommand {
  faction: FactionId;
  command: Command;
}
