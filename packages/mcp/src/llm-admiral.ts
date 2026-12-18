/**
 * ローカルLLMの提督（勢力ひとつ分）。つながらないときや返事が壊れているときは内蔵AIで続ける。
 *
 * 使い方: 核を1刻み進める前に毎回 tick(状態, 前の刻みの出来事) を呼び、返った命令を step に渡す。
 * tick はすぐ返る。LLM への問い合わせは裏で進め、返事が届いた後の tick で命令に直す
 * （凄くゆっくりなリアルタイムなので、考えている間もゲームは止めない）。
 *
 * 仕様書「AIとMCP」の案に沿うところ:
 * - 毎刻みは呼ばず、出来事のとき（着いた・撃ち合いが始まった・新しい敵が見えた・星系を取った/取られた）と、
 *   待機が続いたときだけ問い合わせる。
 * - 問い合わせは「状況を見る」（AdmiralPort.observe）の要約を渡し、返事は「命令を出す」の形
 *   （一覧の識別番号・艦隊・命令の番号）を JSON スキーマで縛って受け取る。
 * - 読めない返事や時間切れのときは、その艦隊だけ内蔵AIで続ける。失敗が続いたり、つながらなかったりしたら、
 *   勢力ごと内蔵AIに切り替え、しばらくしてからもう一度LLMを試す。
 */
import {
  builtinAiCommands,
  isVisibleTo,
  type FactionId,
  type FleetId,
  type IssuedCommand,
  type SimEvent,
  type WorldState,
} from "@slow-armada/sim";
import { AdmiralPort, observationToText, type DecideReply, type Observation } from "./admiral.js";
import { LlmError, type LlmClient, type LlmErrorKind } from "./llm-client.js";

/**
 * 仮の値。仕様書では「時間切れまでの待ち時間」は未決で、ほかもテストプレイで決める。
 * 刻みは 10刻みで1秒（核の PLACEHOLDER.ticksPerSecond）として書いている。
 */
export const LLM_PLACEHOLDER = {
  /** 1回の問い合わせで返事を待つ時間（ミリ秒、仮）。LLMは1回の判断に数秒〜数十秒かかる前提。 */
  timeoutMs: 30_000,
  /** 返事の失敗（時間切れ・読めない返事）がこの回数続いたら、勢力ごと内蔵AIに切り替える（仮）。 */
  maxFailures: 3,
  /** 内蔵AIに切り替えたあと、もう一度LLMを試すまでの刻み数（仮、60秒）。 */
  retryAfterTicks: 600,
  /** 待機中の艦隊に考え直してもらう間隔の刻み数（仮、30秒）。 */
  rethinkTicks: 300,
  /** 同時に問い合わせる数（仮）。ローカルLLMはふつう1つずつしか答えないので1。 */
  maxInFlight: 1,
} as const;

export type LlmAdmiralOptions = Partial<{ -readonly [K in keyof typeof LLM_PLACEHOLDER]: number }> & {
  /** 提督AIへの最初の説明（省くと既定の文）。 */
  systemPrompt?: string;
};

export const DEFAULT_SYSTEM_PROMPT = [
  "あなたは宇宙艦隊シミュレーションの提督です。自分の艦隊1つへの命令を、示された「選べる命令」の中から1つ選びます。",
  "決まり: 相手の艦隊をすべて沈めた方が勝ち。撃ち合いは隻数の多い方が有利。",
  "敵艦隊のいない星系にしばらくとどまると、その星系を奪える。",
  "撤退は、ためている間は撃てずに撃たれ続けるが、成功すれば艦隊は生き残る。",
  "ハイパーレーンは速く、通常航行は遅い。敵星系は原則、超空間航行で侵入する。",
  "答えは指定の JSON だけにする。listId と fleetId は示されたとおりに書き、option には選んだ命令の番号を書く。",
].join("\n");

export interface AdmiralStatus {
  /** llm: LLM が動かしている。fallback: 内蔵AIが動かしている。 */
  mode: "llm" | "fallback";
  /** LLM の名前（「Ollama qwen3:8b」など）。 */
  label: string;
  /** fallback になった理由（画面に出す短い文）。 */
  reason: string | null;
  /** いま返事を待っている問い合わせの数。 */
  inFlight: number;
  /** LLM の返事を命令にできた回数。 */
  decided: number;
  /** 返事の失敗の回数（全部）。 */
  failed: number;
}

interface FleetMemo {
  /** 次の機会に問い合わせたい。 */
  want: boolean;
  /** 問い合わせの急ぎ具合（小さいほど先）。撃ち合いは0、ほかは1。 */
  priority: number;
  /** 最後に問い合わせた刻み。 */
  lastAsk: number;
  /** 返事を待っている。 */
  pending: boolean;
  /**
   * LLM の判断がうまくいかなかったので、内蔵AIに任せている。
   * 問い合わせ直しの間も続け、LLM から使える命令が届いたときにだけ外す。
   */
  builtin: boolean;
}

/** 問い合わせたときの一覧。返事がこの中から選んでいるかを確かめる。 */
interface Asked {
  listId: string;
  fleetId: FleetId;
  options: number[];
}

type Reply =
  | { fleetId: FleetId; asked: Asked; text: string }
  | { fleetId: FleetId; asked: Asked; error: LlmErrorKind; message: string };

export class LlmAdmiral {
  readonly port: AdmiralPort;
  private readonly opts: Required<LlmAdmiralOptions>;
  private readonly memo = new Map<FleetId, FleetMemo>();
  private readonly ready: Reply[] = [];
  private readonly notes: string[] = [];
  private seenEnemies = new Set<FleetId>();
  private mode: "llm" | "fallback" = "llm";
  private reason: string | null = null;
  private fallbackSince = 0;
  private failuresInRow = 0;
  private inFlight = 0;
  private decided = 0;
  private failed = 0;

  constructor(
    readonly faction: FactionId,
    private readonly client: LlmClient,
    options: LlmAdmiralOptions = {},
    private readonly assigned?: ReadonlySet<FleetId>,
  ) {
    this.port = new AdmiralPort(faction);
    this.opts = { ...LLM_PLACEHOLDER, systemPrompt: DEFAULT_SYSTEM_PROMPT, ...stripUndefined(options) };
  }

  status(): AdmiralStatus {
    return {
      mode: this.mode,
      label: this.client.label,
      reason: this.reason,
      inFlight: this.inFlight,
      decided: this.decided,
      failed: this.failed,
    };
  }

  /** 前回から増えたお知らせ（切り替わったときなど）を受け取る。画面のログ用。 */
  takeNotes(): string[] {
    return this.notes.splice(0);
  }

  /**
   * 1刻み分の命令を返す。events は直前の step が返した出来事。
   * 返事が届いていれば命令に直し、LLM に任せていない艦隊には内蔵AIの命令を出す。
   */
  tick(state: WorldState, events: readonly SimEvent[] = []): IssuedCommand[] {
    if (state.result) return [];
    const mine = state.fleets.filter(
      (f) => f.owner === this.faction && !f.destroyed && (!this.assigned || this.assigned.has(f.id)),
    );
    for (const f of mine) {
      if (!this.memo.has(f.id)) {
        this.memo.set(f.id, { want: true, priority: 1, lastAsk: -Infinity, pending: false, builtin: false });
      }
    }

    this.noteEvents(state, events);
    const out = this.applyReplies(state);

    if (this.mode === "fallback" && state.tick - this.fallbackSince >= this.opts.retryAfterTicks) {
      this.probe(state);
    } else if (this.mode === "llm") {
      this.ask(state);
    }

    const llmFleets = new Set(out.map((c) => c.command.fleetId));
    const builtin = builtinAiCommands(state, this.faction).filter((c) => {
      if (this.assigned && !this.assigned.has(c.command.fleetId)) return false;
      if (llmFleets.has(c.command.fleetId)) return false;
      if (this.mode === "fallback") return true;
      return this.memo.get(c.command.fleetId)?.builtin === true;
    });
    return [...out, ...builtin];
  }

  // ---- いつ問い合わせるか ----

  private want(fleetId: FleetId, priority: number): void {
    const m = this.memo.get(fleetId);
    if (!m) return;
    m.priority = m.want ? Math.min(m.priority, priority) : priority;
    m.want = true;
  }

  private noteEvents(state: WorldState, events: readonly SimEvent[]): void {
    const own = (id: FleetId) => state.fleets[id]?.owner === this.faction;
    let everyone = false;
    for (const e of events) {
      switch (e.type) {
        case "combatStarted":
          if (own(e.fleetId)) this.want(e.fleetId, 0);
          break;
        case "gateReached":
        case "pointReached":
        case "fleetArrived":
        case "retreatArrived":
        case "retreatCancelled":
          if (own(e.fleetId)) this.want(e.fleetId, 1);
          break;
        case "systemCaptured":
          if (e.faction === this.faction || e.from === this.faction) everyone = true;
          break;
        case "fleetDestroyed":
          this.memo.delete(e.fleetId);
          break;
        default:
          break;
      }
    }

    // 新しく見えた敵艦隊があれば、撃ち合っていない艦隊に考え直してもらう
    const visible = new Set(
      state.fleets
        .filter((f) => f.owner !== this.faction && !f.destroyed && isVisibleTo(state, f, this.faction))
        .map((f) => f.id),
    );
    for (const id of visible) if (!this.seenEnemies.has(id)) everyone = true;
    this.seenEnemies = visible;

    for (const f of state.fleets) {
      if (f.owner !== this.faction || f.destroyed) continue;
      const m = this.memo.get(f.id);
      if (!m) continue;
      const idle = f.order.kind === "idle" && !f.inCombat && !f.retreat;
      if (everyone && !f.inCombat && !f.retreat) this.want(f.id, 1);
      // 待機が続いたら考え直してもらう
      if (idle && !m.pending && state.tick - m.lastAsk >= this.opts.rethinkTicks) this.want(f.id, 1);
    }
  }

  // ---- 問い合わせ ----

  private ask(state: WorldState): void {
    const queue = [...this.memo.entries()]
      .filter(([, m]) => m.want && !m.pending)
      .sort((p, q) => p[1].priority - q[1].priority || p[0] - q[0]);
    for (const [fleetId, m] of queue) {
      if (this.inFlight >= this.opts.maxInFlight) break;
      m.want = false;
      m.priority = 1;
      const o = this.port.observe(state, fleetId);
      if (!o || o.options.length === 0) continue; // 撤退を始めた後などは選べる命令がない
      // 内蔵AIに任せている艦隊は、使える命令が届くまで内蔵AIのまま（待つ間に止まらないように）
      this.send(state, fleetId, o);
    }
  }

  /** 内蔵AIに切り替えている間に、もう一度つながるか試す（艦隊は内蔵AIのまま）。 */
  private probe(state: WorldState): void {
    if (this.inFlight > 0) return;
    this.fallbackSince = state.tick;
    const fleets = state.fleets.filter(
      (f) => f.owner === this.faction && !f.destroyed && (!this.assigned || this.assigned.has(f.id)),
    );
    for (const f of fleets) {
      const o = this.port.observe(state, f.id);
      if (!o || o.options.length === 0) continue;
      this.send(state, f.id, o);
      return;
    }
  }

  private send(state: WorldState, fleetId: FleetId, o: Observation): void {
    const m = this.memo.get(fleetId);
    if (m) {
      m.pending = true;
      m.lastAsk = state.tick;
    }
    this.inFlight += 1;
    const asked: Asked = { listId: o.listId, fleetId: o.fleet.id, options: o.options.map((x) => x.number) };
    this.client
      .complete({
        system: this.opts.systemPrompt,
        user: observationToText(o),
        schema: replySchema(o),
        timeoutMs: this.opts.timeoutMs,
      })
      .then(
        (text) => this.ready.push({ fleetId, asked, text }),
        (e: unknown) =>
          this.ready.push({
            fleetId,
            asked,
            error: e instanceof LlmError ? e.kind : "unreachable",
            message: e instanceof Error ? e.message : String(e),
          }),
      );
  }

  // ---- 返事 ----

  private applyReplies(state: WorldState): IssuedCommand[] {
    const out: IssuedCommand[] = [];
    for (const r of this.ready.splice(0)) {
      this.inFlight = Math.max(0, this.inFlight - 1);
      const m = this.memo.get(r.fleetId);
      if (m) m.pending = false;

      if ("error" in r) {
        this.fail(state, r.fleetId, r.error, r.message);
        continue;
      }
      const reply = parseReply(r.text);
      if (!reply) {
        this.fail(state, r.fleetId, "badReply", "返事を読めなかった");
        continue;
      }
      // 問い合わせた一覧の中から選んでいなければ失敗（スキーマを守らないつなぎ先）。
      // 連続失敗を数え直す前に確かめないと、この形の返事が続いても内蔵AIに切り替わらない。
      const a = r.asked;
      if (reply.listId !== a.listId || reply.fleetId !== a.fleetId || !a.options.includes(reply.option)) {
        this.fail(state, r.fleetId, "badReply", "問い合わせた一覧にない返事");
        continue;
      }
      // 一覧どおりの返事が届いた＝つながっている
      this.failuresInRow = 0;
      if (this.mode === "fallback") this.recover();

      const result = this.port.decide(state, reply);
      if (result.ok) {
        this.decided += 1;
        if (m) m.builtin = false;
        out.push(result.issued);
        continue;
      }
      // 一覧どおりなのに使えない＝考えている間に一覧が古くなった・状況が変わった（unknownList は期限切れで消えた一覧）。
      // LLM のせいではないので失敗には数えず、この艦隊は使える命令が届くまで内蔵AIに任せる
      if (m) {
        m.builtin = true;
        m.want = true;
      }
    }
    return out;
  }

  private fail(state: WorldState, fleetId: FleetId, kind: LlmErrorKind, message: string): void {
    this.failed += 1;
    this.failuresInRow += 1;
    const m = this.memo.get(fleetId);
    if (m) m.builtin = true;
    if (this.mode === "fallback") {
      this.fallbackSince = state.tick;
      return;
    }
    const cannotConnect = kind === "unreachable" || kind === "http";
    if (cannotConnect || this.failuresInRow >= this.opts.maxFailures) {
      this.mode = "fallback";
      this.fallbackSince = state.tick;
      this.reason = cannotConnect ? "ローカルLLMにつながらない" : "ローカルLLMの返事がうまくいかない";
      this.notes.push(`${this.reason}ため、提督を内蔵AIに切り替えました（${message}）`);
    }
  }

  private recover(): void {
    this.mode = "llm";
    this.reason = null;
    // 各艦隊は LLM から使える命令が届くまで内蔵AIのまま
    for (const m of this.memo.values()) {
      m.builtin = true;
      m.want = true;
    }
    this.notes.push("ローカルLLMの返事が戻ったので、提督をローカルLLMに戻しました");
  }
}

/** 「命令を出す」の返事の形を、この一覧の番号だけに縛ったスキーマ。小さいモデルでも外れにくい。 */
/** 対局前の接続確認。実際の星図や命令は渡さず、提督と同じ応答形式まで検証する。 */
export async function prepareModel(client: LlmClient) {
  const test = { listId: "check", fleet: { id: 0 }, options: [{ number: 1 }] };
  const response = await client.complete({
    system: "接続試験です。指定したJSONだけを返してください。",
    user: "一覧 check、艦隊 0、命令 1。listId は check、fleetId は 0、option は 1 と答えてください。",
    schema: replySchema(test),
    timeoutMs: 120_000,
  });
  const reply = parseReply(response);
  if (reply?.listId !== test.listId || reply.fleetId !== test.fleet.id || reply.option !== 1)
    throw new LlmError("badReply", "提督の命令形式に一致しません");
}
export function replySchema(o: {
  listId: string;
  fleet: { id: number };
  options: readonly { number: number }[];
}): object {
  return {
    type: "object",
    properties: {
      listId: { type: "string", enum: [o.listId] },
      fleetId: { type: "integer", enum: [o.fleet.id] },
      option: { type: "integer", enum: o.options.map((x) => x.number) },
    },
    required: ["listId", "fleetId", "option"],
    additionalProperties: false,
  };
}

/** 返事の文字列を「命令を出す」の形に直す。読めなければ null。 */
export function parseReply(text: string): DecideReply | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const fleetId = toInt(v["fleetId"]);
  const option = toInt(v["option"]);
  if (typeof v["listId"] !== "string" || fleetId === null || option === null) return null;
  return { listId: v["listId"], fleetId, option };
}

function toInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isInteger(v)) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return Number(v.trim());
  return null;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
