import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { ApplyPlan, ApplyState, WriteOperation } from "../core/apply/plan.ts";
import type { DiffEntry } from "../core/diff/diff.ts";
import type { ApplyGateWithEvidence } from "../core/validation/gate.ts";
import { EMPTY_LABELS } from "../workspace/labels.ts";
import {
  buildApplyDialogView,
  toggleAcknowledged,
  type ApplyDialogInput,
} from "./apply-dialog-view.ts";

const keyEntry: DiffEntry = {
  subject: { kind: "key", layer: 0, row: 1, col: 2 },
  change: "changed",
  before: "KC_A",
  after: "KC_B",
  beforeBehavior: "A",
  afterBehavior: "B",
};
const notation: DiffEntry = {
  ...keyEntry,
  change: "notationOnly",
  before: "KC_NO",
  after: "XXXXXXX",
};
const operation: WriteOperation = {
  target: { kind: "key", layer: 0, row: 1, col: 2 },
  command: "key",
  before: [4],
  after: [5],
};
const plan = { operations: [operation, operation] } as unknown as ApplyPlan;

function input(overrides: Partial<ApplyDialogInput>): ApplyDialogInput {
  return {
    step: "review",
    failure: undefined,
    progress: undefined,
    state: undefined,
    changed: [keyEntry, notation],
    gate: undefined,
    labels: EMPTY_LABELS,
    acknowledged: [],
    roundTrips: 0,
    roundTripTotal: 0,
    device: undefined,
    desired: undefined,
    ...overrides,
  };
}

test("読み込みと控えの段階は、進み具合か止まった理由だけを出す", () => {
  const reading = buildApplyDialogView(
    input({ step: "reading", progress: { count: 3, total: 10, label: "keymap" } }),
  );
  deepStrictEqual(reading.body, {
    kind: "preparing",
    step: "reading",
    progress: { count: 3, total: 10 },
    failure: undefined,
  });
  strictEqual(reading.canWrite, false);
  const backup = buildApplyDialogView(input({ step: "backup", failure: "disk full" }));
  if (backup.body.kind !== "preparing") throw new Error("preparing ではない");
  strictEqual(backup.body.failure, "disk full");
});

test("確認は表記だけの差を行にせず件数にする", () => {
  const view = buildApplyDialogView(input({}));
  if (view.body.kind !== "review") throw new Error("review ではない");
  strictEqual(view.changedCount, 2);
  strictEqual(view.body.notationOnlyCount, 1);
  deepStrictEqual(
    view.body.rows.map(({ key: _, ...row }) => row),
    [
      {
        changeLabel: "変更",
        subject: "レイヤー 0、左手 2 段目、外から 3 番目",
        beforeText: "A",
        beforeRaw: "KC_A",
        afterText: "B",
        afterRaw: "KC_B",
      },
    ],
  );
});

test("2 回押しの変更は中身を言葉にし、使っているキーの位置を添える", () => {
  const entry: DiffEntry = {
    subject: { kind: "tapDance", index: 0 },
    change: "changed",
    before: "a",
    after: "b",
    beforeBehavior: "",
    afterBehavior: "",
  };
  const view = buildApplyDialogView(
    input({
      changed: [entry],
      device: { tapDance: [["KC_A", "KC_NO", "KC_NO", "KC_NO", 200]] },
      desired: {
        tapDance: [["KC_A", "KC_LGUI", "KC_B", "KC_NO", 200]],
        layout: [[["KC_Q", "TD(0)"]]],
        encoderLayout: [],
      },
    }),
  );
  if (view.body.kind !== "review") throw new Error("review ではない");
  const [row] = view.body.rows;
  strictEqual(row?.subject, "レイヤー 0、左手 1 段目、外から 2 番目（TD(0)）");
  strictEqual(row?.beforeText, "A");
  strictEqual(row?.afterText, "A、長押し ⌘、2 回押す B");
});

test("確認の段階は warning だけを承認の対象にし、書き込めるのは gate が開いて確認待ちのときだけ", () => {
  const gate = {
    allowed: true,
    fatal: [],
    evidence: {
      diagnostics: [
        {
          id: "w1",
          severity: "warning",
          code: "C1",
          message: "m1",
          subject: { kind: "layer", layer: 1 },
        },
        {
          id: "i1",
          severity: "info",
          code: "C2",
          message: "m2",
          subject: { kind: "layer", layer: 1 },
        },
      ],
    },
  } as unknown as ApplyGateWithEvidence;
  const waiting: ApplyState = { phase: "awaitingConfirmation", plan };
  const view = buildApplyDialogView(
    input({ step: "review", state: waiting, gate, acknowledged: ["w1"] }),
  );
  strictEqual(view.canWrite, true);
  if (view.body.kind !== "review") throw new Error("review ではない");
  deepStrictEqual(
    view.body.warnings.map(({ id, acknowledged }) => ({ id, acknowledged })),
    [{ id: "w1", acknowledged: true }],
  );
  strictEqual(buildApplyDialogView(input({ step: "review", state: waiting })).canWrite, false);
});

test("書き込み中は件数と今の 1 件を出し、Core の phase が step より優先する", () => {
  const view = buildApplyDialogView(
    input({
      state: { phase: "writing", plan, cursor: 1, verified: [operation] },
      roundTrips: 3,
      roundTripTotal: 4,
    }),
  );
  deepStrictEqual(view.body, {
    kind: "writing",
    verifiedCount: 1,
    operationCount: 2,
    roundTrips: 3,
    roundTripTotal: 4,
    current: "レイヤー 0、左手 2 段目、外から 3 番目",
  });
  strictEqual(view.canWrite, false);
});

test("完了は読み直しの失敗を、中断は理由を文にする", () => {
  const completed = buildApplyDialogView(
    input({ state: { phase: "completed", verified: [operation] }, failure: "timeout" }),
  );
  deepStrictEqual(completed.body, { kind: "completed", verifiedCount: 1, failure: "timeout" });

  const aborted = buildApplyDialogView(
    input({ state: { phase: "aborted", reason: "disconnected", verified: 2 } }),
  );
  deepStrictEqual(aborted.body, {
    kind: "aborted",
    verifiedCount: 2,
    reason: "実機が切断された",
  });
});

test("承認の切り替えは id を足し引きする", () => {
  deepStrictEqual(toggleAcknowledged(["a"], "b", true), ["a", "b"]);
  deepStrictEqual(toggleAcknowledged(["a", "b"], "a", false), ["b"]);
});
