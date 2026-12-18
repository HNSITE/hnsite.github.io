/*
 * 화면 오른쪽에 열리는 사용설명서 패널 (PC 화면).
 * 하던 화면은 그대로 두고, 보면서 바로 따라 할 수 있다.
 * 위쪽 메뉴(topbar-menu.js)가 필요할 때만 이 파일을 불러온다.
 * 관리자는 관리자 설명서를, 일반 사용자는 일반 사용자 설명서만 열린다.
 */
import { manualHtml } from "./manual-view.js";

const STORE_KEY = "hnsite:manual-panel";
const MANUAL_URL = "./manual.html";

const SHORT_LABEL = {
  admin: "관리자",
  user: "일반 사용자"
};

// 지금 보고 있는 화면에 맞는 설명 위치
const PAGE_TOPIC = {
  "app.html": "홈 화면",
  "kill.html": "킬내기",
  "bingo.html": "빙고",
  "bingo-room.html": "빙고"
};

let root = null;
let refs = {};
let headings = [];
let state = { manager: false, view: "user" };
let renderToken = 0;
let spyQueued = false;

function readStore() {
  try {
    return JSON.parse(sessionStorage.getItem(STORE_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function writeStore(patch) {
  try {
    sessionStorage.setItem(STORE_KEY, JSON.stringify({ ...readStore(), ...patch }));
  } catch {
    // 저장이 막힌 브라우저에서는 열린 상태만 기억하지 못한다.
  }
}

function ensureStyles() {
  if (document.querySelector("link[data-manual-css]")) return Promise.resolve();

  return new Promise((resolve) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("../assets/manual.css", import.meta.url).href;
    link.dataset.manualCss = "";
    link.onload = () => resolve();
    link.onerror = () => resolve();
    document.head.appendChild(link);
  });
}

function announce(open) {
  window.dispatchEvent(new CustomEvent("hnsite:manual-panel", { detail: { open } }));
}

function build() {
  if (root) return;

  root = document.createElement("aside");
  root.id = "manualPanel";
  root.className = "manual-panel";
  root.hidden = true;
  root.tabIndex = -1;
  root.setAttribute("aria-label", "사용설명서");
  root.innerHTML = `
    <div class="manual-panel-head">
      <strong class="manual-panel-title">사용설명서</strong>
      <span class="tag" data-ref="role"></span>
      <a class="manual-panel-tool manual-panel-tab" data-ref="tab" href="${MANUAL_URL}" target="_blank" rel="noopener">새 탭으로 열기</a>
      <button class="manual-panel-tool manual-panel-close" data-ref="close" type="button" aria-label="닫기">✕</button>
    </div>
    <div class="manual-panel-bar">
      <div class="manual-switch" data-ref="switch" hidden>
        <button type="button" data-view="admin" aria-pressed="false">관리자</button>
        <button type="button" data-view="user" aria-pressed="false">일반 사용자</button>
      </div>
      <select data-ref="toc" aria-label="차례"></select>
    </div>
    <div class="manual-panel-body" data-ref="body">
      <article class="manual-doc" data-ref="doc"></article>
    </div>`;

  root.querySelectorAll("[data-ref]").forEach((element) => {
    refs[element.dataset.ref] = element;
  });

  refs.close.addEventListener("click", () => closeManualPanel({ returnFocus: true }));

  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeManualPanel({ returnFocus: true });
  });

  refs.switch.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-view]");
    if (!button || !state.manager || button.dataset.view === state.view) return;
    setView(button.dataset.view);
  });

  refs.toc.addEventListener("change", () => {
    scrollToHeading(Number(refs.toc.value));
  });

  refs.body.addEventListener("scroll", () => {
    if (spyQueued) return;
    spyQueued = true;
    requestAnimationFrame(updateSpy);
  }, { passive: true });

  // 다른 화면으로 옮겨 가도 읽던 곳에서 이어 볼 수 있게 위치를 적어 둔다.
  window.addEventListener("pagehide", () => {
    if (!root.hidden) writeStore({ top: refs.body.scrollTop });
  });

  document.body.appendChild(root);
}

function buildToc() {
  headings = [...refs.doc.querySelectorAll("h2, h3")];
  refs.toc.innerHTML = "";

  headings.forEach((heading, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = (heading.tagName === "H3" ? "\u3000" : "") + heading.textContent;
    refs.toc.appendChild(option);
  });
}

function scrollToHeading(index) {
  const heading = headings[index];
  if (!heading) return;

  const top = heading.getBoundingClientRect().top - refs.body.getBoundingClientRect().top + refs.body.scrollTop - 12;
  refs.body.scrollTo({ top: Math.max(0, top) });
  updateSpy();
}

// 화면 위쪽 가까이에 지나간 제목 중 가장 아래의 것을 차례에 표시한다.
function updateSpy() {
  spyQueued = false;
  if (!root || root.hidden || !headings.length) return;

  const line = refs.body.getBoundingClientRect().top + refs.body.clientHeight * 0.3;
  let current = 0;
  headings.forEach((heading, index) => {
    if (heading.getBoundingClientRect().top <= line) current = index;
  });
  refs.toc.value = String(current);
}

function topicIndex() {
  const page = location.pathname.split("/").pop() || "index.html";
  const topic = PAGE_TOPIC[page];
  if (!topic) return -1;
  return headings.findIndex((heading) => heading.tagName === "H3" && heading.textContent.includes(topic));
}

async function render(view) {
  const token = ++renderToken;
  const html = await manualHtml(view);
  if (token !== renderToken) return false;

  refs.doc.innerHTML = html;
  state.view = view;
  refs.role.textContent = SHORT_LABEL[view];
  refs.switch.querySelectorAll("button").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.view === view ? "true" : "false");
  });
  buildToc();
  refs.body.scrollTop = 0;
  return true;
}

async function setView(view) {
  if (!(await render(view))) return;
  writeStore({ view, top: 0 });
  updateSpy();
}

export function isManualPanelOpen() {
  return Boolean(root && !root.hidden);
}

// manager: 관리자 설명서를 볼 수 있는 사람인지. 아니면 일반 사용자 설명서만 열린다.
export async function openManualPanel({ manager = false, jump = true, restore = false } = {}) {
  await ensureStyles();
  build();

  const saved = readStore();
  state.manager = manager;
  refs.switch.hidden = !manager;

  const view = manager && saved.view === "user" ? "user" : manager ? "admin" : "user";
  if (!(await render(view))) return;

  root.hidden = false;
  document.documentElement.classList.add("manual-docked");

  if (restore && Number.isFinite(saved.top)) {
    refs.body.scrollTop = saved.top;
  } else if (jump) {
    const index = topicIndex();
    if (index >= 0) scrollToHeading(index);
  }

  updateSpy();
  writeStore({ open: true, view });
  announce(true);

  if (!restore) root.focus({ preventScroll: true });
}

export function closeManualPanel({ returnFocus = false } = {}) {
  if (!root || root.hidden) return;

  writeStore({ open: false, top: refs.body.scrollTop });
  root.hidden = true;
  document.documentElement.classList.remove("manual-docked");
  announce(false);

  if (returnFocus) document.getElementById("manualLink")?.focus();
}

// 채널 접근 권한이 바뀌었을 때(승인 취소, 역할 변경) 패널을 맞춘다.
export function syncManualPanelAccess({ allowed, manager }) {
  if (!root) return;

  if (!allowed) {
    closeManualPanel();
    return;
  }

  state.manager = manager;
  refs.switch.hidden = !manager;
  if (!manager && state.view === "admin" && !root.hidden) setView("user");
}
