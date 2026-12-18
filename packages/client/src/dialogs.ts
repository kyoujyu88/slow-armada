import { drills, drillLimit } from "./drills.js";
import { developmentForecast } from "./development.js";
import { ECONOMY, income, totalPoints, shipTotals, PLACEHOLDER as P, type Facility } from "@slow-armada/sim";
import { decodeSave, autoKey, type Save } from "./checkpoint.js";
import { facilities, duration, fleetName, saveKey, speeds, opponents, Session } from "./session.js";
import { btn, esc, icon, side } from "./ui.js";
import { hulls } from "./shipyard.js";

export type Page =
  | "ai"
  | "menu"
  | "help"
  | "log"
  | "new"
  | "score"
  | "end"
  | "load"
  | "replace"
  | "save"
  | "import"
  | "drills"
  | "brief"
  | "legend";

export function hasSave(key = saveKey) {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
}
function slot(key: string) {
  const manual = key === saveKey;
  const name = manual ? "手動保存" : "自動保存";
  if (!hasSave(key)) return "";
  try {
    const { world: w, setup, savedAt, drill } = decodeSave(localStorage.getItem(key));
    const date = savedAt ? new Date(savedAt).toLocaleString("ja-JP") : "";
    const area = drill
      ? "演習 ・ " + drills[drill.id].title
      : setup.map === "frontier"
        ? "ミラ宙域"
        : "第" + setup.seed + "宙域";
    return `<button class="slot" data-do="${manual ? "confirm-load" : "confirm-auto"}">
      <strong>${icon(manual ? "save" : "clock")} ${name} <small>${date}</small></strong>
      <span>${area} ・ ${duration(Math.floor(w.tick / 10) * 10)} ・ 自領 ${w.systems.filter((s) => s.owner === 0).length}星系 ${icon("arrow", 15)}</span>
    </button>`;
  } catch {
    return "<p class='danger'>" + name + "のデータが壊れているか、形式が異なります。</p>";
  }
}
export function verdict(g: Session) {
  return g.world.result?.winner === 0 ? "勝利" : g.world.result?.winner === null ? "引き分け" : "敗北";
}

export function outcome(g: Session) {
  const result = g.world.result;
  if (!result) return "";
  if (result.winner === null)
    return result.by === "score"
      ? "両軍が同じ決算で目標点に達し、合計点も同点です。"
      : "両軍の最後の艦隊が同時に壊滅しました。";
  const winner = result.winner,
    loser = winner === 0 ? 1 : 0;
  const label = winner === 0 ? "自軍" : "敵軍";
  if (result.by === "annihilation") return label + "が相手の全艦隊を撃破しました。";
  const a = g.campaign.accounts[winner]!.points,
    b = g.campaign.accounts[loser]!.points;
  const gaps = [
    ["経済", a.economy - b.economy],
    ["交易", a.trade - b.trade],
    ["技術", a.research - b.research],
  ] as const;
  const [biggest, margin] = [...gaps].sort((a, b) => b[1] - a[1])[0]!;
  return (
    label + "が" + g.score(winner) + "点で目標を達成。最も差がついたのは" + biggest + "の" + margin + "点です。"
  );
}

function battleDebrief(g: Session) {
  const report = g.drill?.report;
  if (!report) return "";
  const tactic = (kind: string | null) => (kind === "shield" ? "防御" : kind === "salvo" ? "一斉射撃" : "通常");
  const elapsed = (ticks: number) => (ticks / P.ticksPerSecond).toFixed(1) + "秒";
  const forces = (result: typeof report) => {
    const ours = result.fleets.filter((_, id) => g.world.fleets[id]!.owner === 0);
    const tactics = [...new Set(ours.map((f) => tactic(f.tactic)))].join("＋");
    // 各艦隊の表示と同じ単位で合計する。小数点以下の丸めで内訳と1ずれるのを防ぐ。
    const rows = ours.map((f) => shipTotals(f.units));
    const ships = rows.reduce((n, row) => n + row.ships, 0);
    const hp = rows.reduce((n, row) => n + Math.ceil(row.hp), 0);
    return `${tactics}　${elapsed(result.elapsed)}　${ships}隻・${hp.toLocaleString()} HP`;
  };
  const previous = g.previousBattle;
  const rows = report.fleets
    .map((row, id) => {
      const fleet = g.world.fleets[id]!;
      const totals = shipTotals(row.units);
      return `<tr class="${side(fleet.owner)}"><th scope="row">${fleetName(fleet)}</th>
      <td>${tactic(row.tactic)}</td><td>${totals.ships ? totals.ships + "隻" : "壊滅"}</td>
      <td>${Math.ceil(totals.hp).toLocaleString()}${hulls(row)}</td></tr>`;
    })
    .join("");
  return `<div class="debrief">
    <div class="attempt"><b>自軍</b><strong>${forces(report)}</strong></div>
    ${previous?.report ? `<div class="attempt prior"><b>前回${previous.status === "cleared" ? "達成" : "未達"}</b><span>${forces(previous.report)}</span></div>` : ""}
    <table aria-label="演習終了時の両軍の損害"><thead><tr><th>艦隊</th><th>最終戦術</th><th>残存</th><th>耐久 HP</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function scores(g: Session) {
  const c = g.campaign;
  return `<div class="results">${c.accounts
    .map((a, id) => {
      const w = g.world,
        own = w.systems.filter((s) => s.owner === id),
        change = income(w, id);
      const rate = totalPoints(change.points);
      const projected = rate
        ? Math.max(0, Math.ceil((c.goal - g.score(id)) / rate) * ECONOMY.interval - (w.tick % ECONOMY.interval))
        : 0;
      return `<div class="${id === 0 ? "ally" : "enemy"}"><h3>${icon("fleet")} ${id === 0 ? "自軍" : "敵軍"}　${g.score(id)} pt</h3>
      ${c.victory === "score" ? `<div class="score-progress"><i style="width:${Math.min(100, (100 * g.score(id)) / c.goal)}%"></i></div>` : ""}
      <div>支配星系<b>${own.length}</b></div><div>残存艦艇<b>${w.fleets.filter((f) => f.owner === id).reduce((n, f) => n + f.ships, 0)}</b></div>
      <div>経済<b>${a.points.economy}</b></div><div>交易<b>${a.points.trade}</b></div><div>技術<b>${a.points.research}</b></div>
      <div>交易路<b>${change.routes.length}</b></div>
      ${!w.result && c.victory === "score" ? `<div>10秒ごと<b>+${rate} pt</b></div><div>達成まで<b>${rate ? duration(projected) : "—"}</b></div>` : ""}
      </div>`;
    })
    .join("")}</div>
  <p>${g.world.result ? outcome(g) : c.victory === "score" ? "経済・交易・技術の合計が先に" + c.goal + "点に達するか、敵艦隊を全滅させると勝利。到達予想は現在の収入が続く場合の目安です。" : "敵の全艦隊を撃破すると勝利。内政の点数は参考値です。"}</p>`;
}
export function markup(page: Page, g: Session, sound: boolean, replacement?: Facility, file?: Save) {
  const w = g.world;
  const titles = {
    ai: "提督設定",
    menu: "作戦メニュー",
    help: "指揮ガイド",
    new: "新しい宇宙",
    score: "戦況",
    log: "作戦記録",
    end: verdict(g),
    load: "記録から再開",
    import: "作戦ファイルを開く",
    replace: "施設を建て替える",
    save: "作戦を上書き保存",
    drills: "作戦演習",
    brief: g.drill ? drills[g.drill.id].title : "演習目標",
    legend: "星図の凡例",
  };
  let body = "";
  switch (page) {
    case "end":
      body = `<p>${w.result?.by === "score" ? "目標点に到達" : "艦隊戦が決着"}　・　経過 ${duration(Math.floor(w.tick / 10) * 10)}</p>${scores(g)}
      <div class="choices"><button data-do="log">作戦記録</button><button data-do="retry">同じ宇宙で再戦</button>
      <button class="primary" data-do="new">新しい宇宙</button></div>`;
      break;
    case "score":
      body =
        scores(g) +
        `<p>自軍の交易路　${
          income(w, 0)
            .routes.map((l) => g.name(l.a) + " ↔ " + g.name(l.b))
            .join("、") || "なし"
        }</p><p>封鎖されている自軍の交易路　${
          income(w, 0)
            .blocked.map((l) => g.name(l.a) + " ↔ " + g.name(l.b))
            .join("、") || "なし"
        }</p>`;
      break;
    case "ai": {
      const c = g.commanders,
        assistant = g.assistant?.status(),
        opponent = g.admiral?.status();
      const status = (a: typeof assistant) =>
        !a
          ? "内蔵AI"
          : a.mode === "fallback"
            ? "内蔵AI（" + esc(a.reason ?? "接続不可") + "）"
            : esc(a.label) + (a.inFlight ? "・思考中" : "") + "　採用 " + a.decided + " / 失敗 " + a.failed;
      body = `<form id="commanders">
        <p>敵軍　${status(opponent)}<br>自軍　${g.delegated.size ? status(assistant) : "委任中の艦隊なし"}<br>内政　${g.governor ? esc(g.administrator?.status() ?? "内蔵AI") : "手動"}</p>
        <label>敵軍の艦隊をLLMに任せる<input type="checkbox" name="enemy" ${c.enemy ? "checked" : ""}></label>
        <label>自軍の委任艦隊にLLMを使う<input type="checkbox" name="player" ${c.player ? "checked" : ""}></label>
        <label>自軍の内政委任にLLMを使う<input type="checkbox" name="civil" ${c.civil ? "checked" : ""}></label>
        <label>接続方式<select name="provider"><option value="ollama">Ollama</option><option value="openai" ${c.provider === "openai" ? "selected" : ""}>OpenAI 互換</option></select></label>
        <label>モデル名<span class="model-input"><input name="model" autocomplete="off" spellcheck="false" maxlength="160" placeholder="モデルを指定" value="${esc(c.model)}"><button type="button" data-do="models">一覧取得</button></span></label>
        <label id="model-row" hidden>モデル一覧<select id="model-list"></select></label>
        <label>接続先<input name="base" autocomplete="off" spellcheck="false" placeholder="http://localhost:${c.provider === "openai" ? 8080 : 11434}" value="${esc(c.baseUrl)}"></label>
        <label id="think-row" ${c.provider === "openai" ? "hidden" : ""}>思考モード<select name="think"><option value="default">モデルに従う</option><option value="0" ${c.think === "0" ? "selected" : ""}>切</option><option value="1" ${c.think === "1" ? "selected" : ""}>入</option></select></label>
        <div class="probe">
          <button type="button" data-do="probe">モデルを準備</button>
          <span id="probe-status" role="status">対局データを含まないテスト命令で応答を確認します。</span>
        </div>
        <p>有効にした側の戦況と命令候補を進行中に指定先へ送ります。接続先が空欄なら既定のURLを使います。APIキー不要のサーバー専用です。</p>
        <p>自軍は「AI委任」を選んだ艦隊や内政が対象です。接続失敗時は内蔵AIが代行します。この設定は再読み込みでリセットされます。</p>
        <button class="primary" type="submit">設定を反映 ${icon("arrow")}</button>
      </form>`;
      break;
    }
    case "drills":
      body = `<p>ミラ宙域の途中から始まる、ゲーム内60秒の演習です。時間を止めて何度でも試せます。達成後はそのまま対戦を続けられます。</p>
      <div class="exercises-list">${Object.entries(drills)
        .map(
          ([id, info], i) =>
            `<button data-do="practice-${id}">${icon(info.icon, 28)}
        <span><small>0${i + 1} ・ ${info.mode}</small><strong>${info.title}</strong>${info.goal}</span>${icon("arrow")}</button>`,
        )
        .join("")}</div>
      <p>選択すると今の作戦から切り替わります。未保存の指示は失われます。演習中の自動保存はありません。</p>`;
      break;
    case "brief": {
      const d = g.drill!,
        info = drills[d.id];
      const done = d.status !== "active";
      const status = d.status === "cleared" ? "演習達成" : d.status === "missed" ? "演習未達" : "演習目標";
      const report =
        d.status === "cleared"
          ? info.clear
          : d.status === "missed"
            ? (d.report?.elapsed ?? w.tick - d.start) >= drillLimit
              ? "制限時間を過ぎました。"
              : d.id === "battle"
                ? "敵艦隊を撃破する前に、自軍が1艦隊を失いました。"
                : d.id === "refit"
                  ? "第1艦隊が壊滅しました。"
                  : "第1艦隊の残存艦が4隻を下回りました。"
            : info.goal;
      body = `<h3 class="${d.status === "missed" ? "gold" : "ally"}">${status}　・　${info.mode}</h3><p>${report}</p>
      ${battleDebrief(g)}
      ${d.status !== "cleared" ? `<h3>操作のヒント</h3><p>${info.hint}</p>` : ""}
      <p>${done ? "演習は終了しました。時間を再開すると、この宇宙で対戦を続けられます。" : "一時停止と速度変更が使えます。左上の演習目標から説明を開き直せます。"}演習中は手動保存のみです。</p>
      <div class="choices">
      <button data-do="drills">演習を選ぶ</button><button data-do="practice-${d.id}">やり直す</button>
      <button class="primary" data-do="close">星図に戻る ${icon("arrow")}</button></div>`;
      break;
    }
    case "menu": {
      const adm = g.admiral?.status();
      const ai = !adm
        ? "内蔵AI"
        : adm.mode === "fallback"
          ? "内蔵AI（" + esc(adm.reason ?? "接続不可") + "）"
          : esc(adm.label) + (adm.inFlight ? "・思考中" : "");
      body = `<p>${g.setup.map === "frontier" ? "ミラ宙域" : "シード " + g.setup.seed}　・　${w.systems.length}星系　・　敵方針　${opponents[g.campaign.opponent ?? "balanced"]}<br>敵提督　${ai}</p>
        <div class="menu-list">
        <button data-do="new">${icon("planet")}新しい宇宙</button>
        <button data-do="drills">${icon("target")}作戦演習</button>
        <button data-do="save" ${w.result ? "disabled" : ""}>${icon("save")}保存</button>
        <button data-do="load" ${hasSave() || hasSave(autoKey) ? "" : "disabled"}>${icon("retreat")}読み込み</button>
        <button data-do="export" ${w.result ? "disabled" : ""}>${icon("export")}ファイルに保存</button>
        <button data-do="import">${icon("import")}ファイルを開く</button>
        <button data-do="autopause" aria-pressed="${g.autoPause}">${icon("pause")}交戦時の停止　${g.autoPause ? "入" : "切"}</button>
        <button data-do="sound" aria-pressed="${sound}">${icon(sound ? "sound" : "mute")}効果音　${sound ? "入" : "切"}</button>
        <button data-do="ai">${icon("ai")}提督設定</button>
        <button data-do="log">${icon("log")}作戦記録</button>
        <button data-do="guide" aria-pressed="${g.guide}">${icon("flag")}初動ガイド　${g.guide ? "入" : "切"}</button>
        <button data-do="score">${icon("score")}戦況と勝利条件</button>
        <button data-do="help">${icon("help")}指揮ガイド</button>
        <button data-do="legend">${icon("layers")}星図の凡例</button></div>
        <input hidden type="file" accept=".json,application/json" id="game-file">
        <p>${g.drill ? "作戦演習中は通常の試合の自動保存を残します。演習を保存するには「保存」または「ファイルに保存」を選んでください。" : "手動保存と自動保存は各1枠。ゲーム内30秒ごと、交戦による一時停止時とタブを離れたときに自動保存します。別のブラウザや起動先にはファイルで移せます。"}</p>`;
      break;
    }
    case "log":
      body = `<div class="history">${g.log.map((e) => `<p class="${e.tone}"><time>${duration(Math.floor(e.tick / 10) * 10)}</time>${esc(e.text)}</p>`).join("") || "<p>まだ記録はありません。</p>"}</div>`;
      break;
    case "new":
      body = `<form id="setup">
        <label>星図<select name="chart"><option value="frontier">ミラ宙域 ・ 10星系</option><option value="8">自動生成 ・ 8星系</option><option value="10">自動生成 ・ 10星系</option><option value="14">自動生成 ・ 14星系</option></select></label>
        <label id="seed-row" hidden>シード<input type="number" name="seed" min="0" max="2147483647" required value="${Math.floor(Math.random() * 1000000)}"></label>
        <label>勝利条件<select name="victory"><option value="score">点数戦 ・ 殲滅でも勝利</option><option value="annihilation">殲滅戦</option></select></label>
        <label id="goal-row">目標点<select name="goal"><option value="150">150 ・ 短期</option><option value="${ECONOMY.goal}" selected>${ECONOMY.goal} ・ 標準</option><option value="600">600 ・ 長期</option></select></label>
        <label>敵の方針<select name="opponent"><option value="balanced">標準 ・ 拡張と防衛</option><option value="trade">通商重視 ・ 点数戦で交易と研究</option><option value="strike">強襲 ・ 重要施設へ集中攻撃</option></select></label>
        <label>進行速度<select name="speed">${speeds.map((x) => `<option value="${x}" ${x === 1 ? "selected" : ""}>${x === 0.1 ? "0.1倍 ・ 低速指揮 / LLM向け" : x + "倍"}</option>`).join("")}</select></label>
        <label>特殊宙域<input type="checkbox" name="hazards" checked></label>
        <p>未保存の進行は失われます。作成後は時間を止めた状態で始まります。</p>
        <button class="primary" type="submit">この条件で作成 ${icon("arrow")}</button>
      </form>`;
      break;
    case "import": {
      const { world, setup } = file!;
      const region = setup.map === "frontier" ? "ミラ宙域" : "第" + setup.seed + "宙域";
      const ships = world.fleets.filter((f) => f.owner === 0).reduce((n, f) => n + f.ships, 0);
      const points = totalPoints(world.campaign!.accounts[0]!.points);
      body = `<h3>${region}　・　経過 ${duration(Math.floor(world.tick / 10) * 10)}</h3>
      <p>${setup.victory === "annihilation" ? "殲滅戦" : setup.goal + "点戦"}　・　${world.systems.length}星系　・　${setup.speed}倍速<br>
      自領 ${world.systems.filter((s) => s.owner === 0).length} 星系　・　艦艇 ${ships} 隻　・　${points} 点</p>
      <p>現在の作戦を破棄し、一時停止状態で読み込みます。ブラウザの手動保存は残ります。LLMの接続先は今の設定を使います。</p>
      <div class="choices"><button data-do="menu">戻る</button><button class="primary" data-do="confirm-import">この作戦を開く</button></div>`;
      break;
    }
    case "load":
      body = `<p>読み込む記録を選ぶと、現在の進行を破棄して一時停止状態で再開します。</p>${slot(saveKey)}${slot(autoKey)}`;
      break;
    case "save":
      body =
        '<p>以前の記録を現在の作戦で置き換えます。</p><button data-do="confirm-save" class="primary">上書き保存</button>';
      break;
    case "replace": {
      const current = g.campaign.colonies[g.colony]!.facility!;
      const proposed = replacement!;
      const change = developmentForecast(g.projected, g.builds, g.colony, proposed);
      const labels = { credits: "資金", economy: "経済", trade: "交易", research: "技術", routes: "交易路" };
      const differences = (Object.keys(labels) as (keyof typeof labels)[])
        .filter((k) => change[k] !== 0)
        .map(
          (k) =>
            `<strong class="${change[k] > 0 ? "ally" : "danger"}">${labels[k]} ${change[k] > 0 ? "+" : ""}${change[k]}</strong>`,
        );
      const cost = ECONOMY.costs[proposed];
      body = `<p>${g.name(g.colony)}　${facilities[current]} → ${facilities[proposed]}</p>
        <p>建設費 ${cost}　・　着工後の資金 ${g.available() - cost}</p>
        <h3>10秒ごとの収入と交易路の変化</h3>
        <p>${differences.join("　") || "変化なし"}</p>
        <p>現在の領地・封鎖状況で工事と予約が完了した場合の見込みです。完成までは元の施設が稼働し、建て替えても元の費用は戻りません。</p>
        <div class="choices"><button data-do="close">キャンセル</button><button data-do="confirm-build" class="primary">建て替える</button></div>`;
      break;
    }
    case "legend":
      body = `<div class="guide">
      <h3>${icon("crown")} 母星と勢力</h3><p><span class="ally">シアンは自軍</span>、<span class="enemy">赤は敵軍</span>、白は中立。王冠は母星、恒星の外周は占領の進み具合です。星系名のマークは建設済みの施設です。</p>
      <h3>${icon("lane")} 航路</h3><p>小さな菱形は入口施設。金の破線は計画中、シアンの破線は航行中の進路。赤い破線は嵐による閉鎖、二つの点が並ぶ実線は交易路（青緑は自軍、赤は敵軍）。金の×は封鎖中です。</p>
      <h3>${icon("reef")} 暗礁宙域</h3><p>通常航行の速度は半分。超空間から到着できません。</p>
      <h3>${icon("dark")} 暗黒空間</h3><p>視界が狭まり、超空間への移行と撤退ができません。</p>
      <h3>${icon("storm")} 宙域嵐</h3><p>40秒ごとに15秒間レーンを閉鎖。航行中なら通過でき、入口では開通を待ちます。</p></div>`;
      break;
    case "help":
      body = `<div class="guide">
      <h3>01　出航</h3><p>艦隊を選び、星系をクリック。右の3つの航法で時間と経路を比べて出航します。「出航予約」を使うと、開始前に両艦隊へ命令できます。まずは2艦隊を別々の中立星系に送り、15秒とどまって占領しましょう。ミラ宙域の点数戦では、占領後も左上に開発や進軍の候補が表示されます。押すと一時停止し、その候補を確認できます。</p>
      <h3>02　航行を選ぶ</h3><p>ハイパーレーンは施設を経由。超空間航行は原則8秒充填後に直行し、移動中は交戦しません。通常航行は星図の何もない場所も指定できます。空間を選んで「＋ 経由」を押し、次の目的地を選ぶと最大6か所を経由できます。Shift＋クリックでも追加できます。敵領は原則、入口から先へは超空間航行が必要です。暗礁や暗黒で跳べない入口には通常航行で入れます。</p>
      <h3>03　星系開発</h3><p>星系をダブルクリックすると、恒星とその周囲を公転する惑星が見えます。居住可能惑星が多いほど研究所と交易港が、資源惑星が多いほど採掘基地が有利です。交易港が両端にある場合は、高い方の効果を採用します。</p><p>自領は10秒ごとに資金5と経済1点を生みます。交易港と隣接する自領の間に交易路が開きます。敵の交易路上に通常航行で陣取ると、交易を封鎖できます。嵐の閉鎖中も交易が止まり、占領中は建設と生産も止まります。施設は占領した勢力が引き継ぎます。</p>
      <h3>04　研究</h3><p>「研究」で1分野を選択。研究所1つにつき10秒ごとに「居住可能惑星の数＋2」の技術点が得られます。12点、36点で全艦隊や全星系に効果が及びます。最初の成果が出ると分野が固定されます。</p>
      <h3>05　交戦と撤退</h3><p>接近で自動交戦します。B で戦場を拡大すると、各艦の動きと耐久が分かります。艦を押すと照準先も追えます。自領に駐留すると被害が10%軽減されます。一斉射撃か防御を選択。撤退は原則10秒間反撃できず、最寄りの自軍星系に退避します。自領での戦闘は同じ場所に戻ることがあります。自軍の造船所に駐留すると、10秒あたり耐久150の修理と1隻の補充が同時に進みます。交戦・妨害・占領中は中断し、出航すると建造途中の艦の進捗は失われます。</p>
      <h3>06　操作</h3><p>ホイールか2本指で拡縮、ドラッグで移動。Z で星系、B で戦場を拡大、F で星図全体に戻ります。Space で停止・再開、0 で低速（0.1倍）、1〜4 で速度、Q / E で艦隊切替、Shift＋星系で通常航行を選択、H で待機、R で撤退、Esc で選択解除。停止中の指示は再開時に実行されます。</p>
      <p>新しい宇宙では敵の方針も選べます。「通商重視」は点数戦での開発を優先。「強襲」は開幕45秒から1分45秒の間に、手薄な交易港や研究所を狙います。自軍と敵軍の初期資金と艦数は共通です。</p>
      <p>AI委任は自軍の艦隊ごと・内政ごとに設定できます。手動で艦隊に命令すると、その艦隊だけ委任を解除します。</p></div>
      <button data-do="legend">星図の凡例 ${icon("arrow")}</button>`;
      break;
  }
  return `<div class="dialog-head"><h2 id="modal-title">${titles[page]}</h2>${btn("close", "close", "閉じる")}</div><section>${body}<p class="danger" id="error" hidden></p></section>`;
}
