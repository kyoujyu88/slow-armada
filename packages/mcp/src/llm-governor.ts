import {
  ECONOMY,
  RESEARCH,
  buildBlockedReason,
  governorOrders,
  governorResearch,
  neighbors,
  researchBlockedReason,
  totalPoints,
  systemYield,
  type BuildOrder,
  type Facility,
  type ResearchField,
  type ResearchOrder,
  type WorldState,
} from "@slow-armada/sim";
import { LIST_TTL_TICKS } from "./admiral.js";
import { LLM_PLACEHOLDER } from "./llm-admiral.js";
import type { LlmClient } from "./llm-client.js";

const descriptions: Record<Facility, string> = {
  industry: "採掘基地（資金と経済点）",
  trade: "交易港（隣接する自領ごとに資金と交易点）",
  lab: "研究所（技術点と研究の進行）",
  jammer: "ジャマー（跳躍してきた敵艦隊を無力化）",
  dock: "造船所（駐留艦隊を修理・補充）",
};
const fields: Record<ResearchField, string> = {
  drive: "航行工学（通常航行と跳躍の高速化）",
  defense: "防衛工学（被害軽減と撤退準備短縮）",
  commerce: "星間経済（交易と経済点の増加）",
};
type Choice = BuildOrder | ResearchOrder;
interface Request {
  listId: string;
  tick: number;
  choices: Choice[];
  reply?: string;
}
interface Orders {
  builds: BuildOrder[];
  research: ResearchOrder[];
}

function allowed(w: WorldState, choice: Choice) {
  if ("field" in choice)
    return !w.campaign?.accounts[choice.faction]?.field && !researchBlockedReason(w, choice);
  return !w.campaign?.colonies[choice.systemId]?.facility && !buildBlockedReason(w, choice);
}

/** 研究所が動き始めたら分野を決める。手動の建設・研究は上書きしない。 */
function options(w: WorldState, faction: number): Choice[] {
  const c = w.campaign!,
    a = c.accounts[faction]!;
  const territory = w.systems.filter((s) => s.owner === faction && !s.capture);
  if (!a.field && (a.points.research > 0 || territory.some((s) => c.colonies[s.id]!.facility === "lab"))) {
    return RESEARCH.fields.map((field) => ({ faction, field }));
  }
  const site = territory.find((s) => !c.colonies[s.id]!.facility && !c.colonies[s.id]!.project);
  if (!site) return [];
  return (Object.keys(ECONOMY.costs) as Facility[])
    .map((facility) => ({ facility, faction, systemId: site.id }))
    .filter((o) => allowed(w, o));
}

function parse(text: string, r: Request): Choice | undefined {
  try {
    const reply = JSON.parse(text) as { listId: string; option: number };
    if (reply.listId === r.listId && Number.isInteger(reply.option)) return r.choices[reply.option - 1];
  } catch {
    /* 不正な応答は内蔵AIに任せる */
  }
  return undefined;
}

export class LlmGovernor {
  private request: Request | null = null;
  private retryAt = 0;
  private fallback = false;
  private notes: string[] = [];
  constructor(
    readonly faction: number,
    private readonly client: LlmClient,
  ) {}
  status() {
    return this.fallback ? "内蔵AI（LLM再接続待ち）" : this.client.label + (this.request ? "・思考中" : "");
  }
  takeNotes() {
    return this.notes.splice(0);
  }
  tick(w: WorldState): Orders {
    const none: Orders = { builds: [], research: [] };
    const faction = this.faction,
      c = w.campaign;
    if (w.result || !c) return none;
    const builtin = () => ({ builds: governorOrders(w, faction), research: governorResearch(w, faction) });
    const pending = this.request;
    if (pending) {
      const late = w.tick - pending.tick > LIST_TTL_TICKS;
      if (pending.reply === undefined && !late) return this.fallback ? builtin() : none;
      this.request = null;
      const choice = late ? undefined : parse(pending.reply!, pending);
      if (!choice) {
        if (!this.fallback) this.notes.push("内政の回答を利用できないため、内蔵AIに切り替えました");
        this.fallback = true;
        this.retryAt = w.tick + LLM_PLACEHOLDER.retryAfterTicks;
        return builtin();
      }
      if (this.fallback) this.notes.push("内政をローカルLLMに戻しました");
      this.fallback = false;
      if (!allowed(w, choice)) return none;
      return "field" in choice ? { builds: [], research: [choice] } : { builds: [choice], research: [] };
    }
    if (w.tick < this.retryAt || w.tick % 10 !== 0) return this.fallback ? builtin() : none;
    const choices = options(w, faction);
    if (!choices.length) return this.fallback ? builtin() : none;
    const listId = "civil-" + faction + "-" + w.tick;
    const request: Request = { listId, tick: w.tick, choices };
    this.request = request;
    const a = c.accounts[faction]!;
    const lines = [
      "一覧 " +
        listId +
        "　" +
        (c.victory === "score" ? "目標" + c.goal + "点" : "敵艦隊の殲滅") +
        "　資金" +
        a.credits +
        "　現在" +
        totalPoints(a.points) +
        "点",
      "自領の施設　" +
        w.systems
          .filter((s) => s.owner === faction)
          .map((s) => {
            const site = c.colonies[s.id]!;
            const facility = site.project?.facility ?? site.facility;
            return s.name + " " + (facility ? descriptions[facility].split("（")[0] : "未開発");
          })
          .join("、"),
    ];
    const first = choices[0]!;
    if ("systemId" in first) {
      const s = w.systems[first.systemId]!;
      const adjacent = neighbors(w, s.id).filter((id) => w.systems[id]!.owner === faction).length;
      const y = systemYield(s);
      lines.push(
        s.name +
          "に建てる施設を選ぶ。隣接自領" +
          adjacent +
          "星系、居住可能惑星" +
          y.habitable +
          "個、資源惑星" +
          y.resource +
          "個",
      );
      lines.push(
        "10秒ごとの基本効果　採掘で資金+" +
          y.mineCredits +
          " 経済+" +
          y.minePoints +
          "、研究で技術+" +
          y.research +
          "、交易港は開通1路ごと資金+" +
          y.routeCredits +
          " 交易+" +
          y.routePoints,
      );
    } else lines.push("技術12点、36点で強化される研究分野を1つ選ぶ。");
    choices.forEach((o, i) =>
      lines.push(
        i +
          1 +
          "　" +
          ("field" in o ? fields[o.field] : descriptions[o.facility] + "　費用" + ECONOMY.costs[o.facility]),
      ),
    );
    this.client
      .complete({
        system:
          "宇宙艦隊の内政を担当する。勝利に有効な選択肢を1つ選び、一覧の識別子と番号を指定のJSONで答える。",
        user: lines.join("\n"),
        timeoutMs: LLM_PLACEHOLDER.timeoutMs,
        schema: {
          type: "object",
          properties: {
            listId: { type: "string", enum: [listId] },
            option: { type: "integer", enum: choices.map((_, i) => i + 1) },
          },
          required: ["listId", "option"],
          additionalProperties: false,
        },
      })
      .then(
        (text) => {
          request.reply = text;
        },
        () => {
          request.reply = "";
        },
      );
    return this.fallback ? builtin() : none;
  }
}
