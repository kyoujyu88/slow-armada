import { drills, type DrillId } from "./drills.js";
import {
  defaultUniverseConfig,
  type Opponent,
  type Facility,
  type ResearchField,
  type TravelMode,
  type Victory,
} from "@slow-armada/sim";
import { autoKey, decodeSave, maxSaveBytes, type Save } from "./checkpoint.js";
import { hasSave, markup, type Page } from "./dialogs.js";
import { findModels, readCommanders, resetProbe, testConnection } from "./model-settings.js";
import { refresh } from "./panels.js";
import { Renderer } from "./render.js";
import { initialSetup, Session } from "./session.js";
import { btn, el, icon } from "./ui.js";
import "./style.css";
import "./tactical.css";

let game = new Session(initialSetup(new URLSearchParams(location.search)));
const dialog = el("modal") as HTMLDialogElement;
const controls = el("controls");
let replacing: Facility | null = null;
let incoming: Save | undefined;
let finished = false;
let lastAutoTick = 0,
  played = false;
let automaticAvailable = true;
let sound = true;
let audio: AudioContext | undefined;
let dirty = true;
let previousTab = "";
const settingsKey = "slow-armada.settings";
try {
  const settings = JSON.parse(localStorage.getItem(settingsKey) ?? "{}");
  sound = settings.sound !== false;
  game.autoPause = settings.autoPause !== false;
  game.guide = settings.guide !== false;
} catch {
  /* Private browsing can disable localStorage. */
}

el("tools").innerHTML = btn("help", "help", "指揮ガイド") + btn("menu", "menu", "作戦メニュー");
el("map-tools").innerHTML =
  `<button data-do="drills" class="exercises" title="作戦演習" aria-label="作戦演習">${icon("target", 17)}<span>演習</span></button>` +
  btn("legend", "layers", "星図の凡例");
if (hasSave() || hasSave(autoKey)) {
  el("map-tools").insertAdjacentHTML(
    "afterbegin",
    '<button id="resume" data-do="load" title="保存した作戦を選択">続きから</button>',
  );
}
el("zoom").innerHTML =
  btn("minus", "minus", "縮小") +
  '<button id="zoom-value" data-do="fit" title="全体を表示">100%</button>' +
  btn("plus", "plus", "拡大") +
  btn("fit", "focus", "全体を表示");
const renderer = new Renderer(game);

function cue(type: "order" | "combat" | "capture" | "end" | "jump" | "loss") {
  if (!sound || !audio || audio.state !== "running") return;
  const ctx = audio;
  const notes = {
    loss: [330, 247, 185, 123],
    order: [520, 790],
    combat: [210, 160, 210],
    capture: [392, 494, 587],
    end: [330, 494, 659, 988],
    jump: [200, 400],
  }[type];
  notes.forEach((hz, i) => {
    const osc = ctx.createOscillator(),
      gain = ctx.createGain(),
      t = ctx.currentTime + 0.09 * i;
    osc.type = "sine";
    osc.frequency.value = hz;
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.035, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.21);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  });
}
function touchAudio() {
  if (!sound || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    /* optional audio */
  }
}
function invalidate() {
  dirty = true;
  renderer.request();
}
function connect() {
  game.onChange = invalidate;
  game.onCue = cue;
  invalidate();
}
connect();

function visibility() {
  game.clock.setHidden(document.hidden || dialog.open);
  invalidate();
}
function checkpoint() {
  if (game.drill || !automaticAvailable || !played || !game.world.tick || game.world.result) return;
  try {
    game.save(true);
    lastAutoTick = game.world.tick;
  } catch {
    automaticAvailable = false;
    game.notify("自動保存ができません。ブラウザの保存領域を確認してください", "gold", true);
  }
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) checkpoint();
  visibility();
});
window.addEventListener("pagehide", checkpoint);
dialog.addEventListener("close", () => {
  if (!dialog.open) {
    resetProbe();
    dialog.replaceChildren();
    incoming = undefined;
  }
  visibility();
});
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});
function open(page: Page) {
  resetProbe();
  el("tip").hidden = true;
  if (page !== "import") incoming = undefined;
  dialog.innerHTML = markup(page, game, sound, replacing ?? undefined, incoming);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  visibility();
}
function error(text: string) {
  el("error").hidden = false;
  el("error").textContent = text;
  el("error").scrollIntoView({ block: "nearest" });
}
function switchGame(next: Session) {
  next.autoPause = game.autoPause;
  next.guide = game.guide;
  next.configure(game.commanders);
  document.getElementById("resume")?.remove();
  game = next;
  finished = false;
  lastAutoTick = next.world.tick;
  played = false;
  controls.scrollTop = 0;
  dialog.close();
  connect();
  renderer.reset(game);
  visibility();
}
function toggle() {
  if (game.world.result) return open("end");
  game.clock.togglePause();
  game.toast = null;
  invalidate();
}
function save() {
  try {
    game.save();
    dialog.close();
    game.notify("作戦をこのブラウザに保存しました", "good");
  } catch {
    error("ブラウザの保存領域を使用できません。");
  }
}
function exportGame() {
  try {
    const snapshot = game.snapshot();
    const json = JSON.stringify(snapshot);
    const blob = new Blob([json], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download =
      "SlowArmada-" + snapshot.setup.seed + "-" + snapshot.world.tick + "-" + snapshot.savedAt + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    dialog.close();
    game.notify("作戦ファイルのダウンロードを開始しました", "good");
  } catch {
    error("作戦ファイルを作成できませんでした。");
  }
}

async function readGameFile(input: HTMLInputElement) {
  const file = input.files?.[0];
  if (!file) return;
  input.value = "";
  const active = () => dialog.open && input.isConnected;
  try {
    if (file.size >= maxSaveBytes)
      return error("作戦ファイルが大きすぎます。1 MB未満のファイルを選んでください。");
    const json = await file.text();
    if (!active()) return;
    incoming = decodeSave(json);
    open("import");
  } catch {
    if (active()) error("この作戦ファイルを開けません。Slow Armadaで保存したJSONを選んでください。");
  }
}

function switchTab(tab: Session["tab"]) {
  if (tab === "civil") {
    if (typeof game.target === "number" && game.world.systems[game.target]?.owner === 0)
      game.colony = game.target;
    else if (game.world.systems[game.colony]!.owner !== 0)
      game.colony = game.world.systems.find((s) => s.owner === 0)?.id ?? game.home;
  }
  game.tab = tab;
  invalidate();
}
function act(action: string) {
  const [key, arg] = action.split("-");
  const id = Number(arg);
  if (
    game.world.result &&
    !dialog.open &&
    ![
      "menu",
      "help",
      "score",
      "log",
      "legend",
      "drills",
      "fit",
      "focus",
      "plus",
      "minus",
      "new",
      "end",
      "retry",
      "pause",
    ].includes(action)
  )
    return open("end");
  if (key === "practice" && arg && Object.hasOwn(drills, arg)) {
    const practice = Session.exercise(arg as DrillId);
    if (arg === "battle") practice.previousBattle = game.drill?.report ? game.drill : game.previousBattle;
    switchGame(practice);
    if (arg === "escape" || arg === "battle") renderer.battle(0);
    if (arg === "refit") renderer.inspect(practice.home);
    practice.notify(drills[practice.drill!.id].title + "　左上の演習目標でヒントを確認", "gold");
    return;
  }
  switch (action) {
    case "probe":
      void testConnection(error);
      return;
    case "models":
      void findModels(error);
      return;
    case "close":
      dialog.close();
      return;
    case "pause":
      toggle();
      return;
    case "ai":
    case "brief":
    case "drills":
    case "new":
    case "legend":
    case "log":
    case "menu":
    case "end":
    case "load":
    case "score":
    case "help":
      open(action);
      return;
    case "export":
      exportGame();
      return;
    case "import":
      el("game-file").click();
      return;
    case "confirm-import":
      if (incoming) {
        switchGame(new Session(incoming.setup, incoming));
        game.notify("作戦ファイルを読み込みました。再開で時間が進みます", "good");
      }
      return;
    case "save":
      if (hasSave()) open("save");
      else save();
      return;
    case "confirm-save":
      save();
      return;
    case "confirm-load":
    case "confirm-auto":
      try {
        switchGame(Session.load(action === "confirm-auto"));
        game.notify("作戦を読み込みました。再開で時間が進みます", "good");
      } catch {
        error("保存記録を読み込めませんでした。");
      }
      return;
    case "retry":
      switchGame(new Session(game.setup));
      return;
    case "advise": {
      const tip = game.advice;
      if (!tip) return;
      if (!game.clock.userPaused) toggle();
      if (tip.kind === "expand") {
        game.select(tip.fleet);
        game.aim(null);
        game.aim(tip.system, "lane");
        game.notify("候補を表示中。航法を選んで予約し、再開で出航します");
      } else if (tip.kind === "research") {
        switchTab("tech");
        game.notify("技術12点で最初の効果を獲得。分野はそのときに確定します");
      } else {
        switchTab("civil");
        game.colony = tip.system;
        game.notify(
          tip.kind === "trade"
            ? "交易港で隣の自領と交易。建てる施設は自分で選べます"
            : "研究所で10秒ごとに技術4点。研究分野も選べます",
        );
      }
      renderer.fit();
      controls.scrollTop = 0;
      break;
    }
    case "suggest": {
      const tip = game.opening;
      if (!tip) return;
      if (tip.action === "start") {
        switchTab("fleet");
        toggle();
        return;
      }
      if (tip.action === "build") {
        game.build("industry");
        return;
      }
      if (tip.action === "reserve") {
        game.dispatch(true);
        return;
      }
      if (tip.fleet === null) {
        switchTab("civil");
        game.colony = tip.system;
        game.notify("採掘基地で資金を増やすか、研究所で技術を進めましょう");
      } else {
        game.select(tip.fleet);
        game.aim(tip.system, "lane");
        game.notify(
          game.planning
            ? "「出航予約」で時間を止めたまま2艦隊を準備できます"
            : "経路を確認して出航。到着後15秒の駐留で占領できます",
        );
      }
      renderer.fit();
      controls.scrollTop = 0;
      break;
    }
    case "guide":
    case "hideguide":
    case "sound":
    case "autopause":
      if (action === "sound") {
        sound = !sound;
        touchAudio();
        cue("order");
      } else if (action === "autopause") game.autoPause = !game.autoPause;
      else game.guide = !game.guide;
      try {
        localStorage.setItem(
          settingsKey,
          JSON.stringify({ sound, autoPause: game.autoPause, guide: game.guide }),
        );
      } catch {
        /* session only */
      }
      if (action === "hideguide") {
        invalidate();
        return;
      }
      open("menu");
      return;
    case "cancel-research":
      game.research = null;
      break;
    case "tech":
    case "civil":
    case "fleet":
      switchTab(action);
      return;
    case "auto": {
      const f = game.fleet;
      game.delegate(f.id, !game.delegated.has(f.id));
      game.notify(
        game.delegated.has(f.id)
          ? (game.assistant ? "ローカルLLM" : "内蔵AI") + "に委任。手動命令で解除"
          : "手動指揮に戻しました",
      );
      break;
    }
    case "governor":
      game.delegateCivil(!game.governor);
      game.notify(
        game.governor
          ? (game.administrator ? "ローカルLLM" : "内蔵AI") + "に建設と研究を委任しました"
          : "内政委任を解除しました",
      );
      break;
    case "cancel-build":
      game.builds = game.builds.filter((b) => b.systemId !== game.colony);
      break;
    case "confirm-build":
      if (replacing) game.build(replacing);
      dialog.close();
      break;
    case "unwatch":
      renderer.unwatch();
      break;
    case "battle":
      if (game.fleet.inCombat) renderer.battle(game.selected);
      break;
    case "survey": {
      const sid =
        game.tab === "civil"
          ? game.colony
          : typeof game.target === "number"
            ? game.target
            : game.fleet.atSystem;
      if (sid !== null) renderer.inspect(sid);
      else game.notify("拡大したい星系を選んでください");
      break;
    }
    case "plus":
      renderer.magnify(1.25);
      break;
    case "minus":
      renderer.magnify(0.8);
      break;
    case "focus":
      renderer.focus(game.selected);
      break;
    case "fit":
      renderer.fit();
      break;
    case "hold":
    case "retreat":
      if (action === "retreat" && game.activeOrder?.type === "retreat") return;
      game.issue({ type: action, fleetId: game.selected });
      break;
    case "pin":
      game.pin();
      break;
    case "undo":
      game.undoPoint();
      break;
    case "deselect":
      game.aim(null);
      break;
    case "reserve":
      game.dispatch(true);
      break;
    case "dispatch":
      game.dispatch();
      break;
    case "cancel-tactic":
      game.cancel("tactic");
      break;
    case "cancel-retreat":
      game.cancel("retreat");
      break;
    case "cancel":
      game.cancel();
      break;
    default:
      if (key === "repair") {
        game.aim(null);
        game.aim(id);
        if (!game.preview().route) game.setMode("normal");
        renderer.fit();
      }
      if (key === "develop") {
        switchTab("civil");
        game.colony = id;
      }
      if (key === "inspect") renderer.inspect(id);
      if (key === "mode") game.setMode(arg as TravelMode);
      if (key === "speed") game.clock.speed = id;
      if (key === "fleet") game.select(id);
      if (key === "danger") {
        game.tab = "fleet";
        game.aim(id);
      }
      if (key === "colony") game.colony = id;
      if (key === "tactic")
        game.issue({ type: "tactic", fleetId: game.selected, tactic: arg === "salvo" ? "salvo" : "shield" });
      if (key === "research") game.chooseResearch(arg as ResearchField);
      if (key === "build") {
        if (game.campaign.colonies[game.colony]!.facility) {
          replacing = arg as Facility;
          open("replace");
        } else game.build(arg as Facility);
      }
  }
  invalidate();
}
document.addEventListener("click", (e) => {
  touchAudio();
  const b = (e.target as Element).closest<HTMLButtonElement>("button[data-do]");
  if (!b || b.disabled) return;
  if (e.detail > 0) b.blur();
  act(b.dataset.do!);
});
dialog.addEventListener("input", (event) => {
  const input = event.target;
  if (
    input instanceof HTMLElement &&
    input.closest("#commanders") &&
    input.matches('[name="provider"],[name="model"],#model-list,[name="base"],[name="think"]')
  )
    resetProbe();
});
dialog.addEventListener("change", (event) => {
  if (event.target instanceof HTMLInputElement && event.target.id === "game-file") {
    void readGameFile(event.target);
    return;
  }
  const aiForm = document.querySelector<HTMLFormElement>("#commanders");
  if (aiForm) {
    const input = event.target as HTMLInputElement;
    if (input.id === "model-list" && input.value)
      aiForm.querySelector<HTMLInputElement>('[name="model"]')!.value = input.value;
    if (input.name === "provider" || input.name === "base") el("model-row").hidden = true;
    const openai = new FormData(aiForm).get("provider") === "openai";
    aiForm.querySelector<HTMLInputElement>('[name="base"]')!.placeholder = openai
      ? "http://localhost:8080"
      : "http://localhost:11434";
    el("think-row").hidden = openai;
    return;
  }
  const form = document.querySelector<HTMLFormElement>("#setup");
  if (!form) return;
  const data = new FormData(form);
  el("seed-row").hidden = data.get("chart") === "frontier";
  form.querySelector<HTMLInputElement>('[name="seed"]')!.disabled = data.get("chart") === "frontier";
  const scoring = data.get("victory") === "score";
  el("goal-row").hidden = !scoring;
  const enemy = form.querySelector<HTMLSelectElement>('[name="opponent"]')!;
  if (!scoring && enemy.value === "trade") enemy.value = "balanced";
  enemy.querySelector<HTMLOptionElement>('[value="trade"]')!.disabled = !scoring;
});
dialog.addEventListener("submit", (e) => {
  e.preventDefault();
  const data = new FormData(e.target as HTMLFormElement);
  if ((e.target as HTMLFormElement).id === "commanders") {
    const config = readCommanders(data, error);
    if (!config) return;
    game.configure(config);
    dialog.close();
    game.notify("提督の設定を反映しました", "good");
    return;
  }
  const preset = data.get("chart") === "frontier";
  try {
    switchGame(
      new Session({
        ...defaultUniverseConfig(preset ? 20261211 : Number(data.get("seed"))),
        map: preset ? "frontier" : "random",
        systemCount: preset ? 10 : Number(data.get("chart")),
        hazards: data.has("hazards"),
        opponent: data.get("opponent") as Opponent,
        victory: data.get("victory") as Victory,
        goal: Number(data.get("goal")),
        speed: Number(data.get("speed")),
      }),
    );
  } catch {
    error("宇宙を作成できません。シードを変更してください。");
  }
});
document.addEventListener("keydown", (e) => {
  if (dialog.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  if ((e.key === " " || e.key === "Enter") && document.activeElement instanceof HTMLButtonElement) return;
  const key = e.key.toLowerCase();
  const command: Record<string, string> = {
    " ": "pause",
    "0": "speed-0.1",
    "1": "speed-1",
    "2": "speed-2",
    "3": "speed-4",
    "4": "speed-8",
    n: "new",
    h: "hold",
    r: "retreat",
    "?": "help",
    escape: "deselect",
    b: "battle",
    z: "survey",
    f: "fit",
    enter: "dispatch",
  };
  if (key === "q" || key === "e") {
    if (game.world.result) return;
    e.preventDefault();
    const alive = game.mine.filter((f) => !f.destroyed);
    const i = alive.indexOf(game.fleet);
    if (alive.length) game.select(alive[(i + (key === "q" ? -1 : 1) + alive.length) % alive.length]!.id);
    return;
  }
  const action = command[key];
  if (action) {
    e.preventDefault();
    touchAudio();
    if (key === "enter") {
      if (game.tab !== "fleet") return;
      const primary = el("actions").querySelector<HTMLButtonElement>("button.primary");
      if (primary && !primary.disabled) primary.click();
      return;
    }
    act(action);
  }
});
function frame(now: number) {
  if (!dialog.open && !document.hidden) {
    const exercising = game.drill?.status === "active";
    const changed = game.advance(now);
    if (changed) {
      if (!played) document.getElementById("resume")?.remove();
      played = true;
      if (game.world.tick - lastAutoTick >= 300 || game.clock.userPaused) checkpoint();
    }
    if (changed || dirty) {
      el("map-tools").querySelector<HTMLButtonElement>(".exercises")!.hidden = !game.planning;
      refresh(game);
      if (game.tab !== previousTab) {
        controls.scrollTop = 0;
        previousTab = game.tab;
      }
      dirty = false;
    }
    if (now > game.toastUntil) el("toast").hidden = true;
    renderer.draw(now);
    if (game.world.result && !finished) {
      finished = true;
      open("end");
    } else if (exercising && game.drill?.status !== "active") open("brief");
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
