// Логика страницы без браузера: вместо DOM-элементов — простые объекты с теми же полями.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, createTriageClient, render, viewFor } from "../ui.mjs";

const fakeElements = () => ({
  notice: { textContent: "", hidden: true, dataset: {} },
  result: { hidden: true },
  topic: { textContent: "" },
  draft: { textContent: "" },
});

const reply = (status, body) => ({ status, json: async () => body });

test("сбой после успешного разбора: сообщение о ручном разборе, прежний черновик стёрт", () => {
  const elements = fakeElements();
  render(viewFor(200, { status: "ready", topic: "delivery", draft: "Привезём завтра." }), elements);
  assert.equal(elements.topic.textContent, "Доставка");
  assert.equal(elements.draft.textContent, "Привезём завтра.");
  assert.equal(elements.result.hidden, false);

  render(viewFor(200, { status: "manual_review", topic: null, draft: null }), elements);
  assert.equal(elements.draft.textContent, "");
  assert.equal(elements.topic.textContent, "");
  assert.equal(elements.result.hidden, true);
  assert.equal(elements.notice.hidden, false);
  assert.equal(elements.notice.textContent, MESSAGES.manual);
});

test("любой непредвиденный ответ API — тоже ручной разбор", () => {
  const unexpected = [
    [500, { status: "server_error" }],
    [0, null],
    [200, null],
    [200, { status: "ready", topic: "refund", draft: "Вернём деньги." }],
    [200, { status: "ready", topic: "other", draft: "   " }],
  ];
  for (const [status, body] of unexpected) {
    assert.equal(viewFor(status, body).kind, "manual", JSON.stringify(body));
  }
  assert.equal(viewFor(400, { status: "invalid_input" }).kind, "invalid");
});

test("пустой текст не уходит на сервер", async () => {
  const views = [];
  let calls = 0;
  const submit = createTriageClient({
    onView: (view) => views.push(view),
    fetchImpl: async () => { calls += 1; },
  });
  await submit("  \n ");
  assert.equal(calls, 0);
  assert.deepEqual(views.map((view) => view.kind), ["invalid"]);
});

test("сеть упала: ручной разбор", async () => {
  const views = [];
  const submit = createTriageClient({
    onView: (view) => views.push(view),
    fetchImpl: async () => { throw new TypeError("Failed to fetch"); },
  });
  await submit("Где заказ?");
  assert.deepEqual(views.map((view) => view.kind), ["loading", "manual"]);
});

test("ответ на старую заявку, пришедший позже новой, не затирает свежий результат", async () => {
  const requests = [];
  const fetchImpl = (_url, init) =>
    new Promise((resolve) => requests.push({ signal: init.signal, resolve }));
  const views = [];
  const submit = createTriageClient({ onView: (view) => views.push(view), fetchImpl });

  const first = submit("Первая заявка про доставку");
  const second = submit("Вторая заявка про цену");
  assert.equal(requests[0].signal.aborted, true, "старый запрос должен отменяться");

  requests[1].resolve(reply(200, { status: "ready", topic: "pricing", draft: "Ответ на вторую" }));
  await second;
  requests[0].resolve(reply(200, { status: "ready", topic: "delivery", draft: "Ответ на первую" }));
  await first;

  assert.equal(views.at(-1).draft, "Ответ на вторую");
  assert.equal(views.filter((view) => view.kind === "ready").length, 1);
});
