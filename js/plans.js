// 등급 관리(개발자 전용): 채널마다 무료·베타·체험·유료·만료를 바꾼다.
// 결제 연동은 없다. 입금을 확인하면 여기서 직접 올려 준다.

import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { collection, deleteDoc, doc, getDocs, onSnapshot, serverTimestamp, Timestamp, updateDoc } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { firebaseErrorMessage } from "./error-messages.js";
import { showConfirm } from "./ui-dialog.js";
import { initDeveloperChannelTools } from "./developer-channel-tools.js";
import { setTopbarContext } from "./topbar-menu.js";
import { isDeveloper, loadPlatformProfile } from "./channel-context.js";
import { COMPARE, LIMITS, REQUEST_COLLECTION, STATUS_LABEL, STATUS_LIST, planInfo, planText } from "./plan.js";

const DAY = 86400000;
const PERIODS = [["+14일", { days: 14 }], ["+1개월", { months: 1 }], ["+3개월", { months: 3 }], ["+6개월", { months: 6 }], ["+1년", { months: 12 }]];
const DEFAULT_PERIOD = { trial: { days: 14 }, active: { months: 1 } };

// requests: 채널에서 들어온 유료 신청 (채널 id → 신청)
const state = { channels: [], owners: new Map(), requests: new Map(), filter: "all", search: "" };

const loadingPanel = document.getElementById("loadingPanel");
const requestsHost = document.getElementById("plansRequests");
const content = document.getElementById("plansContent");
const rowsHost = document.getElementById("plansRows");
const summaryHost = document.getElementById("plansSummary");
const compareHost = document.getElementById("plansCompare");

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "disabled" || key === "checked") el[key] = Boolean(value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

/* ---------- 날짜 ---------- */

const pad = (n) => String(n).padStart(2, "0");
const dayText = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const inputMs = (value) => (value ? new Date(`${value}T00:00:00`).getTime() : NaN);

function addPeriod(baseMs, period) {
  const d = new Date(baseMs);
  if (period.days) d.setDate(d.getDate() + period.days);
  if (period.months) {
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + period.months);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  }
  return d.getTime();
}

/* ---------- 목록 ---------- */

function ownerName(channel) {
  const owner = state.owners.get(channel.ownerUid);
  return owner?.name || "—";
}

function shownChannels() {
  const term = state.search.toLocaleLowerCase("ko");
  return state.channels.filter((channel) => {
    if (state.filter !== "all" && planInfo(channel).status !== state.filter) return false;
    return !term || String(channel.name || "").toLocaleLowerCase("ko").includes(term);
  });
}

function drawSummary() {
  const counts = Object.fromEntries(STATUS_LIST.map((status) => [status, 0]));
  state.channels.forEach((channel) => { counts[planInfo(channel).status] += 1; });
  const chip = (id, label, count) => h("button", {
    type: "button", class: `plans-chip ${id}`, "aria-pressed": String(state.filter === id),
    onclick: () => { state.filter = state.filter === id && id !== "all" ? "all" : id; drawSummary(); drawRows(); }
  }, label, h("b", {}, count));
  summaryHost.replaceChildren(
    chip("all", "전체", state.channels.length),
    ...STATUS_LIST.map((status) => chip(status, STATUS_LABEL[status], counts[status])));
}

function drawRows() {
  const list = shownChannels();
  if (!list.length) {
    rowsHost.replaceChildren(h("tr", {}, h("td", { colspan: "7", class: "plans-empty" }, state.channels.length ? "조건에 맞는 채널이 없습니다." : "채널이 없습니다.")));
    return;
  }
  rowsHost.replaceChildren(...list.map((channel) => {
    const plan = planInfo(channel);
    const suspended = channel.status === "suspended";
    const left = plan.free || plan.endsAt === null ? "—" : plan.expired ? (plan.endsAt > Date.now() ? "—" : "지남") : `${Math.max(plan.daysLeft, 0)}일`;
    return h("tr", { class: suspended ? "suspended" : "" },
      h("td", {}, h("div", { class: "plans-name" }, h("b", {}, channel.name || "이름 없음"),
        state.requests.has(channel.id) ? h("span", { class: "plans-tag ask" }, "신청") : null,
        suspended ? h("span", { class: "plans-tag" }, "비활성") : null)),
      h("td", {}, ownerName(channel)),
      h("td", {}, h("span", { class: "plans-tags" },
        channel.bingoEnabled === true ? h("span", { class: "plans-tag" }, "빙고") : null,
        channel.killEnabled === true ? h("span", { class: "plans-tag" }, "킬내기") : null)),
      h("td", {}, h("span", { class: `plans-pill ${plan.status}` }, plan.label)),
      h("td", {}, plan.free ? "—" : plan.endsAt === null ? "무기한" : dayText(plan.endsAt)),
      h("td", { class: !plan.free && !plan.expired && plan.daysLeft !== null && plan.daysLeft <= 7 ? "plans-soon" : "" }, left),
      h("td", { class: "plans-act" }, h("button", { type: "button", class: "secondary compact-button", onclick: () => openEditor(channel) }, "변경")));
  }));
}

/* ---------- 유료 신청 ---------- */

function drawRequests() {
  const list = [...state.requests.values()].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  requestsHost.classList.toggle("hidden", list.length === 0);
  if (!list.length) { requestsHost.replaceChildren(); return; }
  requestsHost.replaceChildren(
    h("h2", {}, "유료 신청", h("b", {}, list.length)),
    h("ul", {}, list.map((item) => {
      const channel = state.channels.find((entry) => entry.id === item.id);
      const asked = item.createdAt?.toMillis?.();
      return h("li", {},
        h("b", { class: "plans-req-name" }, channel?.name || item.channelName || "이름 없음"),
        h("span", { class: "plans-req-by" }, item.requesterName || "—"),
        h("span", { class: "plans-req-at" }, Number.isFinite(asked) ? dayText(asked) : ""),
        channel ? h("span", { class: `plans-pill ${planInfo(channel).status}` }, planInfo(channel).label) : null,
        h("span", { class: "plans-req-act" },
          h("button", { type: "button", disabled: !channel, onclick: () => channel && openEditor(channel, { approve: true }) }, "승인"),
          h("button", { type: "button", class: "secondary", onclick: () => rejectRequest(item) }, "거절")));
    })));
}

async function rejectRequest(item) {
  if (!await showConfirm(`${item.channelName || "이 채널"}의 유료 신청을 거절할까요?`, { title: "유료 신청 거절", confirmText: "거절", danger: true })) return;
  try {
    await deleteDoc(doc(db, REQUEST_COLLECTION, item.id));
    flash("신청을 거절했습니다.");
  } catch (failure) {
    console.error("신청 거절 실패", failure);
    flash(firebaseErrorMessage(failure, "거절하지 못했습니다."), true);
  }
}

function watchRequests() {
  onSnapshot(collection(db, REQUEST_COLLECTION), (snapshot) => {
    state.requests = new Map(snapshot.docs.map((item) => [item.id, { id: item.id, ...item.data() }]));
    drawRequests();
    drawRows();
  }, (failure) => console.error("유료 신청 조회 실패", failure));
}

/* ---------- 비교표 ---------- */

function drawCompare() {
  compareHost.replaceChildren(
    h("h2", {}, "무료 · 유료"),
    h("table", { class: "plans-compare" },
      h("thead", {}, h("tr", {}, h("th", {}, "항목"), h("th", {}, "무료"), h("th", {}, "유료"))),
      h("tbody", {}, COMPARE.map(([label, value]) => (value
        ? h("tr", {}, h("td", {}, label), h("td", {}, value(LIMITS.free)), h("td", {}, value(LIMITS.paid)))
        : h("tr", { class: "group" }, h("th", { colspan: "3" }, label)))))),
    h("div", { class: "plans-note" }, "베타 = 체험 = 유료"));
}

/* ---------- 변경 창 ---------- */

function flash(text, bad = false) {
  const node = h("div", { class: `plans-toast ${bad ? "bad" : ""}`, role: "status" }, text);
  document.body.append(node);
  setTimeout(() => node.remove(), bad ? 5000 : 2600);
}

function openEditor(channel, { approve = false } = {}) {
  const before = planInfo(channel);
  const raw = STATUS_LIST.includes(channel.subscriptionStatus) ? channel.subscriptionStatus : "beta";
  let status = raw;
  const date = h("input", { type: "date", "aria-label": "만료일" });
  if (before.endsAt !== null && raw !== "free") date.value = dayText(before.endsAt);
  // 신청을 승인할 때는 유료로, 기간은 오늘부터 기본 1개월로 맞춰 놓고 시작한다.
  if (approve) {
    status = "active";
    if (before.expired || before.free || before.endsAt === null || before.endsAt <= Date.now()) date.value = dayText(addPeriod(startOfToday(), DEFAULT_PERIOD.active));
  }
  const error = h("p", { class: "plans-error", role: "alert" });
  const preview = h("p", { class: "plans-preview", "aria-live": "polite" });
  const seg = h("div", { class: "plans-seg", role: "group", "aria-label": "등급" });
  const chips = h("div", { class: "plans-periods" });
  const save = h("button", { type: "button" }, "저장");

  const needsDate = () => status !== "free" && status !== "expired";

  function refresh() {
    seg.replaceChildren(...STATUS_LIST.map((id) => h("button", {
      type: "button", class: `plans-seg-btn ${id}`, "aria-pressed": String(status === id),
      onclick: () => {
        status = id;
        if (id === "free") date.value = "";
        else if (id === "expired") date.value = before.endsAt !== null && raw !== "free" ? dayText(before.endsAt) : "";
        else if (DEFAULT_PERIOD[id] && !date.value) date.value = dayText(addPeriod(startOfToday(), DEFAULT_PERIOD[id]));
        error.textContent = "";
        refresh();
      }
    }, STATUS_LABEL[id])));
    date.disabled = !needsDate();
    chips.replaceChildren(
      ...PERIODS.map(([label, period]) => h("button", {
        type: "button", class: "secondary compact-button", disabled: !needsDate(),
        onclick: () => {
          const current = inputMs(date.value);
          date.value = dayText(addPeriod(Number.isFinite(current) && current > startOfToday() ? current : startOfToday(), period));
          error.textContent = "";
          refresh();
        }
      }, label)),
      h("button", { type: "button", class: "secondary compact-button", disabled: !needsDate() || !date.value, onclick: () => { date.value = ""; refresh(); } }, "무기한"));
    const until = needsDate() ? (date.value ? `${date.value}까지` : "무기한") : "";
    preview.textContent = [STATUS_LABEL[status], until].filter(Boolean).join(" · ");
  }
  date.addEventListener("input", () => { error.textContent = ""; refresh(); });

  const close = () => { layer.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (event) => { if (event.key === "Escape") close(); };

  save.addEventListener("click", async () => {
    error.textContent = "";
    let endsAt = null;
    if (status === "expired") endsAt = channel.subscriptionEndsAt ?? null;
    else if (needsDate() && date.value) {
      const ms = inputMs(date.value);
      if (!Number.isFinite(ms)) { error.textContent = "만료일을 확인해 주세요."; return; }
      if (status !== "beta" && ms < startOfToday()) { error.textContent = "만료일은 오늘 이후여야 합니다."; return; }
      endsAt = Timestamp.fromDate(new Date(`${date.value}T23:59:59`));
    }
    const patch = { subscriptionStatus: status, subscriptionEndsAt: endsAt, updatedAt: serverTimestamp() };
    const paidNow = (id) => id === "trial" || id === "active";
    if (status === "free") patch.subscriptionStartedAt = null;
    else if (paidNow(status) && !paidNow(raw)) patch.subscriptionStartedAt = Timestamp.now();

    save.disabled = true;
    save.textContent = "저장 중...";
    try {
      await updateDoc(doc(db, "channels", channel.id), patch);
      Object.assign(channel, patch);
      delete channel.updatedAt;
      // 유료로 올렸으면 기다리던 신청은 끝난 것이므로 지운다. (지우지 못해도 등급은 이미 바뀌었다)
      if (state.requests.has(channel.id) && ["beta", "trial", "active"].includes(status)) {
        deleteDoc(doc(db, REQUEST_COLLECTION, channel.id)).catch((failure) => console.error("처리한 신청을 지우지 못했습니다", failure));
      }
      drawSummary();
      drawRows();
      close();
      flash(`${channel.name || "채널"} · ${planText(planInfo(channel))}`);
    } catch (failure) {
      console.error("등급 저장 실패", failure);
      error.textContent = status === "free" && String(failure?.code).includes("permission-denied")
        ? "무료 등급을 쓰려면 보안 규칙을 먼저 게시해야 합니다."
        : firebaseErrorMessage(failure, "저장하지 못했습니다.");
      save.disabled = false;
      save.textContent = "저장";
    }
  });

  const layer = h("div", { class: "plans-modal", role: "dialog", "aria-modal": "true", "aria-label": "등급 변경" },
    h("div", { class: "plans-modal-backdrop", onclick: close }),
    h("section", { class: "plans-dialog" },
      h("header", {}, h("h2", {}, channel.name || "이름 없음"), h("span", { class: `plans-pill ${before.status}` }, planText(before))),
      h("div", { class: "plans-field" }, h("span", {}, "등급"), seg),
      h("div", { class: "plans-field" }, h("span", {}, "만료일"), h("div", { class: "plans-date" }, date, chips)),
      preview,
      error,
      h("footer", {}, save, h("button", { type: "button", class: "secondary", onclick: close }, "닫기"))));
  document.body.append(layer);
  document.addEventListener("keydown", onKey);
  refresh();
  save.focus();
}

/* ---------- 불러오기 ---------- */

async function load() {
  const [channels, users] = await Promise.all([getDocs(collection(db, "channels")), getDocs(collection(db, "users"))]);
  state.channels = channels.docs.map((item) => ({ id: item.id, ...item.data() }))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ko"));
  state.owners = new Map(users.docs.map((item) => [item.id, item.data()]));
  drawSummary();
  drawRequests();
  drawRows();
}

document.getElementById("plansSearch").addEventListener("input", (event) => { state.search = event.target.value.trim(); drawRows(); });
document.getElementById("plansRefresh").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try { await load(); } catch (failure) { console.error(failure); flash(firebaseErrorMessage(failure, "불러오지 못했습니다."), true); }
  button.disabled = false;
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("./index.html");
  try {
    const profile = await loadPlatformProfile(user);
    if (!isDeveloper(profile)) return location.replace("./channels.html");
    setTopbarContext({ user, profile, context: null });
    await initDeveloperChannelTools(user, profile, null);
    document.getElementById("userEmail").textContent = user.email || "";
    const badge = document.getElementById("roleBadge");
    badge.textContent = "개발자";
    badge.dataset.role = "developer";
    drawCompare();
    await load();
    watchRequests();
    loadingPanel.classList.add("hidden");
    content.classList.remove("hidden");
  } catch (failure) {
    console.error(failure);
    loadingPanel.replaceChildren(
      h("h2", {}, "열 수 없습니다."),
      h("p", {}, firebaseErrorMessage(failure, "등급 정보를 불러오지 못했습니다.")),
      h("a", { class: "service-button inline-button", href: "./channels.html" }, "채널 목록으로"));
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  await signOut(auth);
  location.replace("./index.html");
});
