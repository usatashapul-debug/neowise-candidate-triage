// Логика страницы. DOM трогают только render и mountTriage,
// поэтому всё остальное проверяется тестами в Node без браузера.

export const TOPIC_LABELS = Object.freeze({
  delivery: "Доставка",
  pricing: "Цена и стоимость",
  other: "Другое",
});

export const MESSAGES = Object.freeze({
  loading: "Разбираем заявку…",
  invalid: "Введите текст заявки: пустую заявку разобрать нельзя.",
  manual:
    "AI не смог разобрать эту заявку, черновика нет. Разберите её вручную: определите тему и напишите ответ сами.",
});

/** Ответ API → что видит менеджер. Всё непредвиденное — ручной разбор, а не пустой черновик. */
export function viewFor(httpStatus, body) {
  if (httpStatus === 400 && body?.status === "invalid_input") {
    return { kind: "invalid", message: MESSAGES.invalid };
  }
  if (
    httpStatus === 200 &&
    body?.status === "ready" &&
    Object.hasOwn(TOPIC_LABELS, body.topic) &&
    typeof body.draft === "string" &&
    body.draft.trim() !== ""
  ) {
    return { kind: "ready", topic: TOPIC_LABELS[body.topic], draft: body.draft };
  }
  return { kind: "manual", message: MESSAGES.manual };
}

/** Рисует состояние. Тема и черновик стираются в любом состоянии, кроме ready. */
export function render(view, { notice, result, topic, draft }) {
  const ready = view.kind === "ready";
  notice.textContent = ready ? "" : view.message;
  notice.dataset.kind = view.kind;
  notice.hidden = ready;
  // textContent, а не innerHTML: текст модели не может стать разметкой на странице.
  topic.textContent = ready ? view.topic : "";
  draft.textContent = ready ? view.draft : "";
  result.hidden = !ready;
}

/**
 * Отправляет заявки и передаёт в onView только ответ на последнюю из них.
 * Прошлый запрос при новом отменяется, а его ответ, если всё же пришёл позже, отбрасывается.
 */
export function createTriageClient({
  onView,
  fetchImpl = (...args) => fetch(...args),
  timeoutMs = 5_000,
}) {
  let latest = 0;
  let pending = null;

  return async function submit(text) {
    const id = ++latest;
    pending?.abort();
    pending = null;

    if (typeof text !== "string" || text.trim() === "") {
      onView(viewFor(400, { status: "invalid_input" }));
      return;
    }

    const controller = new AbortController();
    pending = controller;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    onView({ kind: "loading", message: MESSAGES.loading });

    let view;
    try {
      const reply = await fetchImpl("/api/triage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        signal: controller.signal,
      });
      const body = await reply.json().catch(() => null);
      view = viewFor(reply.status, body);
    } catch {
      view = viewFor(0, null); // сеть упала, сервер не ответил вовремя или запрос отменён
    } finally {
      clearTimeout(timer);
    }

    if (id !== latest) return;
    pending = null;
    onView(view);
  };
}

export function mountTriage(doc) {
  const form = doc.querySelector("form");
  const message = doc.querySelector("#message");
  const elements = {
    notice: doc.querySelector("#notice"),
    result: doc.querySelector("#result"),
    topic: doc.querySelector("#topic"),
    draft: doc.querySelector("#draft"),
  };
  const submit = createTriageClient({ onView: (view) => render(view, elements) });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit(message.value);
  });
}
