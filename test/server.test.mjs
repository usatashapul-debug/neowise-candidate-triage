// Проверка настоящего server.mjs по HTTP: сервер запускается отдельным процессом на свободном порту.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

let server;
let baseUrl;

before(async () => {
  server = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stderr.resume();
  baseUrl = await new Promise((resolve, reject) => {
    let output = "";
    server.stdout.setEncoding("utf8");
    server.stdout.on("data", (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolve(match[0]);
    });
    server.once("exit", (code) => reject(new Error(`сервер завершился с кодом ${code}`)));
  });
}, { timeout: 10_000 });

after(() => server?.kill());

const post = (body) =>
  fetch(`${baseUrl}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

test("некорректный ввод: 400 invalid_input", async () => {
  const bad = ["", "{", "null", "{}", '{"text":""}', '{"text":"   "}', '{"text":42}'];
  for (const body of bad) {
    const reply = await post(body);
    assert.equal(reply.status, 400, `тело: ${body}`);
    assert.deepEqual(await reply.json(), { status: "invalid_input" });
  }
});

test("обычная заявка: 200 ready", async () => {
  const reply = await post(JSON.stringify({ text: "Когда будет доставка?" }));
  assert.equal(reply.status, 200);
  const body = await reply.json();
  assert.deepEqual(Object.keys(body).sort(), ["draft", "status", "topic"]);
  assert.equal(body.status, "ready");
  assert.equal(body.topic, "delivery");
  assert.ok(body.draft.trim().length > 0);
});

for (const marker of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`сбой ${marker}: 200 manual_review без темы и черновика`, async () => {
    const started = performance.now();
    const reply = await post(JSON.stringify({ text: `Где мой заказ? ${marker}` }));
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { status: "manual_review", topic: null, draft: null });
    assert.ok(performance.now() - started < 1000, "сервер ждал модель дольше лимита");
  });
}

test("страница и её скрипт отдаются", async () => {
  const page = await fetch(`${baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /\/ui\.mjs/);
  const script = await fetch(`${baseUrl}/ui.mjs`);
  assert.equal(script.status, 200);
  assert.match(script.headers.get("content-type"), /^text\/javascript/);
});
