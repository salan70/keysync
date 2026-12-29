import { deepStrictEqual, match, ok, strictEqual } from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Actions, Profile } from "../core/profile/schema.ts";
import type { ProfileWorkspace } from "../workspace/profile-files.ts";
import { ruleKeymap, ruleSubject } from "./keymap.ts";
import {
  assigned,
  type Check,
  differentHands,
  find,
  type Keymap,
  letters,
  notOn,
  sameLayer,
} from "./kit.ts";
import { checkActiveRules, checkRules, deviceRules } from "./run.ts";

const ACTIONS: Actions = {
  schema: "keysync/actions@1",
  actions: {
    clipboard: {
      label: "履歴",
      description: "クリップボードの履歴を出す",
      send: { key: "v", mods: ["cmd", "shift"] },
    },
  },
};

const PROFILE: Profile = {
  schema: "keysync/profile@1",
  layers: ["base", "nav"],
  keys: {},
  devices: {},
};

function keymap(keys: readonly Partial<Keymap["keys"][number]>[]): Keymap {
  return {
    device: "cornix",
    layers: ["base", "nav"],
    keys: keys.map((key) => ({
      layer: "base",
      position: "q",
      hand: "left",
      finger: "other",
      gesture: "press",
      mods: [],
      ...key,
    })),
    keyNames: [...letters, "enter", "4"],
    actions: { clipboard: { key: "v", mods: ["cmd", "shift"] } },
  };
}

const messages = (check: Check, keys: Parameters<typeof keymap>[0]): readonly string[] =>
  check(keymap(keys)).map(({ message }) => message);

test("find は修飾キーの順番と、名前か直接かを問わずに探す", () => {
  const map = keymap([
    { key: "v", mods: ["shift", "cmd"] },
    { key: "v", mods: ["cmd"] },
    { key: "v", mods: ["cmd", "shift"], action: "clipboard", layer: "nav" },
  ]);
  strictEqual(find(map, "cmd+shift+v").length, 2);
  strictEqual(find(map, { action: "clipboard" }).length, 2);
  strictEqual(find(map, "v").length, 0);
});

test("assigned は無いものだけを、レイヤーを絞ればそのレイヤーで報告する", () => {
  const keys = [{ key: "a" }, { key: "b", layer: "nav" }];
  deepStrictEqual(messages(assigned(["a", "b", "c"]), keys), ["c がどこにも無い"]);
  deepStrictEqual(messages(assigned(["a", "b"], { layer: "base" }), keys), ["b が base に無い"]);
});

test("sameLayer は 1 つのレイヤーで全部押せるときだけ通す", () => {
  const split = [{ key: "a" }, { key: "b", layer: "nav" }];
  deepStrictEqual(messages(sameLayer(["a", "b"]), split), [
    "同じレイヤーにそろっていない（a: base、b: nav）",
  ]);
  deepStrictEqual(messages(sameLayer(["a", "b"]), [...split, { key: "b" }]), []);
});

test("notOn は指と手の両方に当てはまる場所だけを違反にする", () => {
  const keys = [
    { key: "enter", finger: "thumb", hand: "left" },
    { key: "enter", finger: "thumb", hand: "right" },
  ] as const;
  strictEqual(messages(notOn(["enter"], { finger: "thumb" }), keys).length, 2);
  strictEqual(messages(notOn(["enter"], { finger: "thumb", hand: "left" }), keys).length, 1);
});

test("differentHands は同じレイヤーの同じ手だけを違反にし、手が決まらないキーは調べない", () => {
  const check = differentHands("a", "b");
  strictEqual(messages(check, [{ key: "a" }, { key: "b" }]).length, 1);
  strictEqual(messages(check, [{ key: "a" }, { key: "b", hand: "right" }]).length, 0);
  strictEqual(messages(check, [{ key: "a" }, { key: "b", layer: "nav" }]).length, 0);
  const { hand: _, ...unknown } = keymap([{ key: "a" }]).keys[0]!;
  const map = keymap([]);
  strictEqual(check({ ...map, keys: [unknown, { ...unknown, key: "b" }] }).length, 0);
});

test("無いキー、修飾キー、レイヤー、ショートカットは書き間違いとして止める", () => {
  const throws = (check: Check): string => {
    try {
      check(keymap([]));
    } catch (error) {
      return (error as Error).message;
    }
    return "";
  };
  match(throws(assigned(["entr"])), /キー entr は無い/);
  match(throws(assigned(["command+a"])), /修飾キー command は無い/);
  match(throws(assigned(["a"], { layer: "nab" })), /レイヤー nab は無い/);
  match(throws(assigned([{ action: "clip" }])), /ショートカット clip が actions.yaml に無い/);
});

test("Mac の esc は手が決まらず、文字キーは左右が決まる", () => {
  const { keys } = ruleKeymap(PROFILE, ACTIONS, "mac-jis");
  const hand = (position: string) => keys.find((key) => key.position === position)?.hand;
  strictEqual(hand("a"), "left");
  strictEqual(hand("j"), "right");
  strictEqual(hand("escape"), undefined);
});

test("違反した場所は、機器ごとの盤面の位置になる", () => {
  const layers = ["base", "nav"];
  deepStrictEqual(ruleSubject("mac-ansi", layers, { layer: "nav", position: "a" }), {
    kind: "macKey",
    layer: 1,
    keyCode: "a",
  });
  strictEqual(ruleSubject("cornix", layers, { layer: "base", position: "q" }).kind, "key");
  deepStrictEqual(ruleSubject("cornix", layers, { layer: "base", position: "?" }), {
    kind: "layer",
    layer: 0,
  });
  deepStrictEqual(ruleSubject("cornix", layers, undefined), { kind: "document" });
});

const WORKSPACE = {
  name: "main",
  profile: PROFILE,
  actions: ACTIONS,
  devices: { "mac-jis": {} },
} as unknown as ProfileWorkspace;

/** `rules.ts` を置いて検査し、`mac-jis` の診断を返す。 */
async function check(source: string) {
  const root = await mkdtemp(join(tmpdir(), "keysync-rules-test-"));
  await writeFile(join(root, "rules.ts"), source);
  const found = await checkRules(root, WORKSPACE);
  strictEqual(found?.size, 1);
  return found.get("mac-jis") ?? [];
}

const one = (body: string, name = "sample"): string =>
  `import { defineRules, type Keymap } from "keysync/rules";
export default defineRules([{ name: ${JSON.stringify(name)}, check: (keymap: Keymap) => { ${body} } }]);`;

async function failure(source: string): Promise<string> {
  const found = await check(source);
  deepStrictEqual(
    found.map(({ code, severity }) => [code, severity]),
    [["rules/failed", "error"]],
  );
  return found[0]?.message ?? "";
}

test("違反は severity の既定が warning の診断になる", async () => {
  const [found, ...rest] = await check(
    one('return [{ message: keymap.device, at: { layer: "base", position: "a" } }];'),
  );
  strictEqual(rest.length, 0);
  strictEqual(found?.code, "rules/sample");
  strictEqual(found.severity, "warning");
  strictEqual(found.message, "mac-jis");
  deepStrictEqual(found.subject, { kind: "macKey", layer: 0, keyCode: "a" });
});

test("型の誤り、例外、名前の誤りは、違反が無いことにせず error にする", async () => {
  match(await failure(one("return keymap.nothing;")), /TS2339.*nothing/);
  match(await failure(one('throw new Error("だめ");')), /sample: だめ/);
  match(await failure(one("return [];", "Bad Name")), /ルールの名前/);
  match(await failure("export default 1;"), /defineRules/);
});

test("終わらないルールは時間で止める", async () => {
  match(await failure(one("for (;;) {}")), /秒以内に終わらない/);
});

test("ファイル、通信、環境、時刻、乱数に届かない", async () => {
  const [found] = await check(
    one(`const all = globalThis as unknown as Record<string, unknown>;
      const math = Math as unknown as Record<string, unknown>;
      return [{ message: ["process", "require", "fetch", "WebSocket", "Buffer", "Date", "setTimeout"]
        .filter((name) => all[name] !== undefined).join() + String(math["random"]) }];`),
  );
  strictEqual(found?.message, "undefined");
  match(
    await failure(`// @ts-ignore
import { readFileSync } from "node:fs";
export default [{ name: "x", check: () => [{ message: String(readFileSync("/etc/hosts")) }] }];`),
    /import できるのは keysync\/rules だけ/,
  );
});

test("実行環境が投げた例外をたどっても、外の process に届かない", async () => {
  const [found] = await check(`// @ts-ignore
const escaped: string = await import("node:fs").then(
  () => "import",
  (error: Error) => {
    try {
      return String(error.constructor.constructor("return typeof process")());
    } catch {
      return "blocked";
    }
  },
);
export default [{ name: "x", check: () => [{ message: escaped }] }];`);
  strictEqual(found?.message, "blocked");
});

test("rules.ts が無ければ検査しない。配列セットの無い workspace では error にする", async () => {
  const root = await mkdtemp(join(tmpdir(), "keysync-rules-test-"));
  strictEqual(await checkActiveRules(root), undefined);
  deepStrictEqual(await deviceRules(root, "mac-jis"), []);
  await writeFile(join(root, "rules.ts"), "export default [];");
  const [found] = await deviceRules(root, "mac-jis");
  strictEqual(found?.severity, "error");
  ok(found.message.includes("keysync profile import"));
});
