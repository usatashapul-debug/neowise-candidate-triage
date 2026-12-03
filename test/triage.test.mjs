import { test } from "node:test";
import assert from "node:assert/strict";
import { classify } from "../mock-ai.mjs";
import { MODEL_TIMEOUT_MS, parseModelOutput, parseTriageText, triage } from "../triage.mjs";

const MANUAL = { status: "manual_review", topic: null, draft: null };

test("пустой, отсутствующий, нестроковый ввод и битый JSON отклоняются", () => {
  const bad = [
    "", "{", "null", "[]", '"текст"', "{}",
    '{"text":""}', '{"text":"  \\n\\t "}', '{"text":42}', '{"text":null}', '{"text":["a"]}',
  ];
  for (const body of bad) assert.equal(parseTriageText(body), null, `тело: ${body}`);
  assert.equal(parseTriageText('{"text":"Когда доставка?"}'), "Когда доставка?");
});

test("корректный ответ модели: ready с темой и черновиком", async () => {
  const cases = [
    ["Когда будет доставка?", "delivery"],
    ["Какая цена?", "pricing"],
    ["Здравствуйте!", "other"],
  ];
  for (const [text, topic] of cases) {
    const result = await triage(text, { classify });
    assert.equal(result.status, "ready");
    assert.equal(result.topic, topic);
    assert.ok(result.draft.trim().length > 0);
  }
});

const failures = [
  ["[error]", "model_error"],
  ["[bad-json]", "invalid_output"],
  ["[bad-topic]", "invalid_output"],
  ["[empty-draft]", "invalid_output"],
  ["[timeout]", "timeout"],
];

for (const [marker, reason] of failures) {
  test(`сбой ${marker}: manual_review, причина ${reason}`, async () => {
    const reasons = [];
    const started = performance.now();
    const result = await triage(`Где мой заказ? ${marker}`, {
      classify,
      onManualReview: (r) => reasons.push(r),
    });
    assert.deepEqual(result, MANUAL);
    assert.deepEqual(reasons, [reason]);
    // Имитатор на [timeout] думает 1200 мс; мы ждём только 300.
    assert.ok(performance.now() - started < 1000, "ответ дольше лимита");
  });
}

test("лимит ожидания модели — 300 мс", () => {
  assert.equal(MODEL_TIMEOUT_MS, 300);
});

test("таймаут срабатывает, даже если модель не слушает отмену, и отменяет её запрос", async () => {
  let signal;
  const hanging = (_text, options) => {
    signal = options.signal;
    return new Promise(() => {}); // модель не отвечает никогда
  };
  const started = performance.now();
  const result = await triage("Где заказ?", { classify: hanging, timeoutMs: 50 });
  assert.deepEqual(result, MANUAL);
  assert.equal(signal.aborted, true);
  assert.ok(performance.now() - started < 500);
});

test("ответ модели проверяется целиком, лишние поля отбрасываются", () => {
  const bad = [
    undefined, 42, "", "null", "[]", '"delivery"',
    '{"topic":"delivery"}', '{"topic":"Delivery","draft":"Ок"}',
    '{"topic":"delivery","draft":5}', '{"topic":null,"draft":"Ок"}',
  ];
  for (const raw of bad) assert.equal(parseModelOutput(raw), null, `ответ: ${raw}`);
  assert.deepEqual(
    parseModelOutput('{"topic":"other","draft":"Ответ","debug":"секрет"}'),
    { topic: "other", draft: "Ответ" },
  );
});
