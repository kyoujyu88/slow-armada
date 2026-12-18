import { prepareModel, LlmError } from "@slow-armada/mcp";
import { clientFor, type Commanders } from "./session.js";
import { el } from "./ui.js";

type Report = (text: string) => void;
export function readCommanders(data: FormData, report: Report, test = false): Commanders | null {
  const config: Commanders = {
    enemy: data.has("enemy"),
    player: data.has("player"),
    civil: data.has("civil"),
    model: String(data.get("model") ?? "").trim(),
    baseUrl: String(data.get("base") ?? "").trim(),
    provider: data.get("provider") === "openai" ? "openai" : "ollama",
    think: data.get("think") === "default" ? "default" : data.get("think") === "1" ? "1" : "0",
  };
  if (test || config.enemy || config.player || config.civil) {
    if (!config.model) {
      report("使用するモデル名を指定してください。");
      return null;
    }
    if (!validServer(config.baseUrl)) {
      report("認証情報やクエリを含まないサーバーのURLを指定してください。");
      return null;
    }
  }
  return config;
}
let probe: AbortController | null = null;
export function resetProbe() {
  probe?.abort();
  probe = null;
  const output = document.getElementById("probe-status");
  if (!output) return;
  output.className = "";
  output.textContent = "対局データを含まないテスト命令で応答を確認します。";
  el("commanders").querySelector<HTMLButtonElement>('[data-do="probe"]')!.textContent = "モデルを準備";
}
export async function testConnection(report: Report) {
  if (probe) return resetProbe();
  const form = el("commanders") as HTMLFormElement;
  const config = readCommanders(new FormData(form), report, true);
  if (!config) return;
  const test = new AbortController();
  probe = test;
  const button = form.querySelector<HTMLButtonElement>('[data-do="probe"]')!;
  const output = el("probe-status");
  el("error").hidden = true;
  button.textContent = "テスト中止";
  output.textContent = "モデルを読み込み、命令の応答形式を確認中です。最大120秒かかります。";
  output.className = "";
  const start = performance.now();
  try {
    await prepareModel(clientFor(config, test.signal));
    if (test.signal.aborted) return;
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    output.className = "good";
    output.textContent = "応答確認　" + seconds + "秒。低速のモデルは0.1倍速で開始できます。";
  } catch (e) {
    if (test.signal.aborted) return;
    output.className = "danger";
    output.textContent =
      e instanceof LlmError && e.kind === "timeout"
        ? "120秒で時間切れ。モデルの読み込み状況を確認してください。"
        : e instanceof LlmError && e.kind === "badReply"
          ? "応答が命令形式と一致しません。JSONスキーマ対応のモデルを指定してください。"
          : location.protocol === "file:"
            ? "接続できません。Play.cmdから起動して再度お試しください。"
            : "接続先・モデル名とサーバーの起動状態を確認してください。";
  } finally {
    if (probe === test) {
      probe = null;
      button.textContent = "再テスト";
    }
  }
}

function validServer(base: string) {
  if (!base) return true;
  try {
    const u = new URL(base);
    return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash;
  } catch {
    return false;
  }
}

export async function findModels(error: Report) {
  const form = el("commanders") as HTMLFormElement;
  const provider = form.querySelector<HTMLSelectElement>('[name="provider"]')!.value;
  const server = form.querySelector<HTMLInputElement>('[name="base"]')!;
  const openai = provider === "openai";
  const base = (server.value.trim() || server.placeholder).replace(/\/+$/, "");
  if (!validServer(base)) return error("接続先には認証情報やクエリを含まないURLを指定してください。");
  const button = form.querySelector<HTMLButtonElement>('[data-do="models"]')!;
  const options = el("model-list") as HTMLSelectElement;
  el("error").hidden = true;
  el("model-row").hidden = true;
  button.disabled = true;
  button.textContent = "取得中";
  const unchanged = () =>
    form.isConnected &&
    (server.value.trim() || server.placeholder).replace(/\/+$/, "") === base &&
    new FormData(form).get("provider") === provider;
  try {
    const response = await fetch(base + (openai ? "/v1/models" : "/api/tags"), {
      signal: AbortSignal.timeout(6000),
      credentials: "omit",
    });
    if (!response.ok) throw Error("status");
    const data = await response.json();
    const rows = openai ? data.data : data.models;
    if (!Array.isArray(rows)) throw Error("format");
    if (!unchanged()) return;
    const names = rows
      .map((item) => (openai ? item?.id : item?.name))
      .filter((name): name is string => typeof name === "string" && !!name.trim());
    if (!names.length) return error("使用できるモデルがありません。手動でモデル名を入力することもできます。");
    options.replaceChildren(
      new Option(names.length + " 件のモデルから選択", ""),
      ...names.map((name) => new Option(name, name)),
    );
    el("model-row").hidden = false;
    options.focus();
  } catch {
    if (unchanged())
      error(
        "モデル一覧を取得できません。接続先とブラウザの通信許可を確認してください。ファイルから開いた場合は Play.cmd からの起動もお試しください。",
      );
  } finally {
    button.disabled = false;
    button.textContent = "一覧取得";
  }
}
