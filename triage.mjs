// Разбор заявки: проверка входа, вызов модели с ограничением по времени и проверка её ответа.
// Здесь нет HTTP, поэтому логику можно проверить тестами напрямую.

export const ALLOWED_TOPICS = Object.freeze(["delivery", "pricing", "other"]);
export const MODEL_TIMEOUT_MS = 300;

export function manualReview() {
  return { status: "manual_review", topic: null, draft: null };
}

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";

/**
 * Тело запроса → текст заявки или null, если вход некорректен:
 * битый JSON, не объект, нет поля text, text не строка или строка из одних пробелов.
 */
export function parseTriageText(rawBody) {
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!isPlainObject(payload) || !isNonEmptyString(payload.text)) return null;
  return payload.text;
}

/**
 * Ответ модели → { topic, draft } или null, если ответ нельзя показывать менеджеру:
 * не строка, не JSON-объект, тема вне списка, черновик пустой или из одних пробелов.
 * Лишние поля модели наружу не попадают.
 */
export function parseModelOutput(raw) {
  if (typeof raw !== "string") return null;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(data)) return null;
  const { topic, draft } = data;
  if (typeof topic !== "string" || !ALLOWED_TOPICS.includes(topic)) return null;
  if (!isNonEmptyString(draft)) return null;
  return { topic, draft };
}

/**
 * Спрашивает модель и возвращает тело ответа API.
 * Модель ждём не дольше timeoutMs: по таймауту её запрос отменяется через AbortSignal,
 * а ответ не ждётся, даже если модель сигнал не слушает.
 * Любой сбой (таймаут, ошибка, плохой ответ) превращается в manual_review;
 * причина уходит в onManualReview, чтобы её можно было записать в лог.
 */
export async function triage(
  text,
  { classify, timeoutMs = MODEL_TIMEOUT_MS, onManualReview = () => {} },
) {
  const controller = new AbortController();
  let timedOut = false;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(`model did not answer in ${timeoutMs} ms`));
      controller.abort();
    }, timeoutMs);
  });

  let raw;
  try {
    raw = await Promise.race([classify(text, { signal: controller.signal }), deadline]);
  } catch {
    onManualReview(timedOut ? "timeout" : "model_error");
    return manualReview();
  } finally {
    clearTimeout(timer);
  }

  const output = parseModelOutput(raw);
  if (!output) {
    onManualReview("invalid_output");
    return manualReview();
  }
  return { status: "ready", ...output };
}
