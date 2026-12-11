/** 勢力・星系・艦隊の識別子。並び順を決めやすいよう整数にしている。 */
export type FactionId = number;
export type SystemId = number;
export type FleetId = number;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Faction {
  id: FactionId;
  name: string;
}

export interface StarSystem {
  id: SystemId;
  name: string;
  position: Vec2;
}

/** 星系どうしをつなぐハイパーレーン（a < b で持つ）。移動での使い方は未実装。 */
export interface Hyperlane {
  a: SystemId;
  b: SystemId;
}

export type FleetOrder =
  | { kind: "idle" }
  | { kind: "moveToSystem"; target: SystemId };

export interface Fleet {
  id: FleetId;
  owner: FactionId;
  /** 隻数。艦種や1隻ごとの状態は未決のため、いまは数だけ。 */
  ships: number;
  position: Vec2;
  /** いる星系。移動中は null。 */
  atSystem: SystemId | null;
  order: FleetOrder;
}

export interface UniverseConfig {
  seed: number;
  systemCount: number;
  factionCount: number;
  fleetsPerFaction: number;
  shipsPerFleet: number;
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
  fleets: Fleet[];
}

/** 外（画面・AI・サーバー）から核に渡す命令。 */
export type Command = { type: "moveFleet"; fleetId: FleetId; target: SystemId };

/** どの勢力がいつ出した命令か。 */
export interface IssuedCommand {
  faction: FactionId;
  command: Command;
}
