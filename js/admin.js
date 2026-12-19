// 플랫폼 관리(개발자·플랫폼 관리자 전용): 채널 · 신청 · 관리자(역할)를 한 화면에서 일하듯 다룬다.
// 팝업 없이 표 + 오른쪽 상세 패널로 처리한다. 쓰기 작업은 admin-actions.js에 있다.

import { auth } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { Timestamp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { setTopbarContext } from "./topbar-menu.js";
import { PLATFORM_CAN_KEYS, isDeveloper, isTopDeveloper, loadPlatformProfile, platformCan, platformCanList, platformRoleLabel, setCurrentChannelId } from "./channel-context.js";
import { showConfirm } from "./ui-dialog.js";
import { openChannelMemberManagement } from "./channel-members.js";
import { validateChannelName } from "./name-registry.js";
import { REQUEST_GRADE, STATUS_LABEL, STATUS_LIST, TIERS, TIER_LABEL, planInfo, planText, requestTier } from "./plan.js";
import * as act from "./admin-actions.js";

const SECTIONS = [["channels", "채널"], ["requests", "신청"], ["developers", "관리자"]];
const PERIODS = [["+14일", { days: 14 }], ["+1개월", { months: 1 }], ["+3개월", { months: 3 }], ["+6개월", { months: 6 }], ["+1년", { months: 12 }]];
const DEFAULT_PERIOD = { trial: { days: 14 }, lite: { months: 1 }, active: { months: 1 } };
const askLabel = (request) => `${TIER_LABEL[requestTier(request)]} 신청`;   // 신청한 등급이 붙은 이름. 예: Basic 신청
const SOON_DAYS = 7;
const DESC_FIRST = ["members", "activity", "created"];   // 처음 누르면 큰 값이 위로

const state = {
  user: null,
  profile: null,
  section: "channels",
  channels: [],
  users: [],
  owners: new Map(),
  creation: [],            // 채널 생성 신청(대기)
  planList: [],            // 유료 신청
  planReq: new Map(),      // 채널 id → 유료 신청
  grade: "all",
  flag: "",
  search: "",
  sort: { key: "urgent", dir: 1 },
  stats: new Map(),        // 채널 id → { members, activity }  (표에 쓰는 값)
  detail: new Map(),       // 채널 id → { members, pending, bingo, kill }  (상세 패널에 쓰는 값)
  statsBusy: false,
  selected: null,         // 채널 id | "new" | null
  approve: false,          // 신청 목록에서 승인으로 들어왔는가
  newOwner: "",
  newRequest: ""
};

let ui = {};                       // 지금 그려 놓은 화면의 부품들
let panel = { dirty: () => false, refreshAsk: () => {} };

const loadingPanel = document.getElementById("loadingPanel");
const content = document.getElementById("admContent");
const bodyHost = document.getElementById("admBody");
const titleHost = document.getElementById("admTitle");
const navHost = document.getElementById("admNav");
const tabsHost = document.getElementById("admTabs");
const toastHost = document.getElementById("admToasts");

/* ---------- 작은 도구 ---------- */

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "value" || key === "checked" || key === "disabled") el[key] = key === "value" ? value : Boolean(value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const pad = (n) => String(n).padStart(2, "0");
const dayText = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
const inputMs = (value) => (value ? new Date(`${value}T00:00:00`).getTime() : NaN);
const askedAt = (item) => item?.createdAt?.toMillis?.() || 0;
const askedText = (item) => (askedAt(item) ? dayText(askedAt(item)) : "—");
const personName = (person) => person?.name || person?.email || "이름 없음";
const byName = (a, b) => String(a.name || a.email || "").localeCompare(String(b.name || b.email || ""), "ko");

// 지금 로그인한 사람이 이 기능을 쓸 수 있는가. 개발자는 전부, 플랫폼 관리자는 개발자가 켜 준 것만.
const can = (key) => platformCan(state.profile, key);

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

function toast(text, bad = false) {
  const node = h("div", { class: `adm-toast${bad ? " bad" : ""}`, role: "status" }, text);
  toastHost.append(node);
  setTimeout(() => node.remove(), bad ? 5000 : 2600);
}

const ownerOf = (channel) => state.owners.get(channel.ownerUid) || null;
const ownerText = (channel) => { const owner = ownerOf(channel); return owner ? personName(owner) : "—"; };

function remainText(plan) {
  if (plan.free || plan.endsAt === null) return "—";
  if (plan.expired) return plan.endsAt <= Date.now() ? "지남" : "—";
  return `${Math.max(plan.daysLeft, 0)}일`;
}

const isSoon = (plan) => !plan.free && !plan.expired && plan.daysLeft !== null && plan.daysLeft <= SOON_DAYS;

function gradeTag(plan) {
  return h("span", { class: `adm-g ${plan.status}` }, plan.label);
}

function agoText(ms) {
  const days = Math.round((startOfToday() - new Date(ms).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return "오늘";
  if (days === 1) return "어제";
  if (days < 7) return `${days}일 전`;
  if (days < 30) return `${Math.floor(days / 7)}주 전`;
  if (days < 365) return `${Math.floor(days / 30)}개월 전`;
  return `${Math.floor(days / 365)}년 전`;
}

const createdMs = (channel) => channel.createdAt?.toMillis?.() || 0;
const numText = (value) => (value === null || value === undefined ? "—" : String(value));

// 마지막 활동: null 알 수 없음, 0 한 번도 없음
function activityText(ms) {
  if (ms === null || ms === undefined) return "—";
  return ms ? agoText(ms) : "없음";
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("복사했습니다.");
  } catch (error) {
    console.error("복사 실패", error);
    toast("복사하지 못했습니다.", true);
  }
}

/* ---------- 이동 · 변경 확인 ---------- */

const sectionFromHash = () => {
  const name = location.hash.replace("#", "");
  return SECTIONS.some(([id]) => id === name) ? name : "channels";
};

async function confirmDiscard() {
  if (!panel.dirty()) return true;
  return showConfirm("저장하지 않은 변경을 버릴까요?", { title: "변경 버리기", confirmText: "버리기", danger: true });
}

async function navigate(section) {
  if (section === state.section) return;
  if (!await confirmDiscard()) return;
  state.section = section;
  state.selected = null;
  panel = { dirty: () => false, refreshAsk: () => {} };
  if (location.hash !== `#${section}`) history.pushState(null, "", `#${section}`);
  drawAll();
}

/* ---------- 왼쪽 메뉴와 제목 ---------- */

function pendingTotal() {
  return state.creation.length + state.planList.length;
}

function drawNav() {
  const total = pendingTotal();
  const make = () => SECTIONS.map(([id, label]) => h("button", {
    type: "button",
    class: state.section === id ? "on" : "",
    "aria-current": state.section === id ? "page" : null,
    onclick: () => navigate(id)
  }, label, id === "requests" && total ? h("span", { class: "adm-badge" }, total > 99 ? "99+" : total) : null));
  navHost.replaceChildren(...make());
  tabsHost.replaceChildren(...make());
  titleHost.textContent = SECTIONS.find(([id]) => id === state.section)?.[1] || "";
}

function drawAll() {
  drawNav();
  if (state.section === "channels") drawChannels();
  else if (state.section === "requests") drawRequests();
  else drawDevelopers();
}

/* =====================================================================
   채널
===================================================================== */

function flagsOf(channel) {
  const plan = planInfo(channel);
  return {
    plan,
    ask: state.planReq.has(channel.id),
    soon: isSoon(plan),
    expired: plan.status === "expired",
    suspended: channel.status === "suspended"
  };
}

function matches(channel) {
  const f = flagsOf(channel);
  if (state.grade !== "all" && f.plan.status !== state.grade) return false;
  if (state.flag && !f[state.flag]) return false;
  const term = state.search.toLocaleLowerCase("ko");
  if (!term) return true;
  const owner = ownerOf(channel);
  return `${channel.name || ""} ${owner?.name || ""} ${owner?.email || ""}`.toLocaleLowerCase("ko").includes(term);
}

const GRADE_RANK = { active: 0, trial: 1, beta: 2, free: 3, expired: 4 };

// 급한 순: 유료 신청 > 만료 > 곧 만료 > 비활성 > 나머지 (곧 만료는 가까운 날짜가 먼저)
function urgency(channel) {
  const f = flagsOf(channel);
  if (f.ask) return 0;
  if (f.expired) return 1;
  if (f.soon) return 2;
  if (f.suspended) return 3;
  return 4;
}

const byChannelName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), "ko");

// 값을 아직 모르는(null) 채널은 정렬 방향과 상관없이 맨 아래로 보낸다.
function compareValue(a, b, dir) {
  const unknownA = a === null || a === undefined;
  const unknownB = b === null || b === undefined;
  if (unknownA || unknownB) return unknownA === unknownB ? 0 : unknownA ? 1 : -1;
  return a === b ? 0 : (a < b ? -1 : 1) * dir;
}

function compare(a, b) {
  const { key, dir } = state.sort;
  const pa = planInfo(a);
  const pb = planInfo(b);
  let diff = 0;
  if (key === "urgent") {
    diff = urgency(a) - urgency(b);
    if (!diff && urgency(a) === 2) diff = (pa.endsAt ?? Infinity) - (pb.endsAt ?? Infinity);
    return diff || byChannelName(a, b);
  }
  if (key === "grade") diff = (GRADE_RANK[pa.status] - GRADE_RANK[pb.status]) * dir;
  else if (key === "ends") diff = compareValue(pa.endsAt, pb.endsAt, dir);
  else if (key === "members") diff = compareValue(state.stats.get(a.id)?.members, state.stats.get(b.id)?.members, dir);
  else if (key === "activity") diff = compareValue(state.stats.get(a.id)?.activity, state.stats.get(b.id)?.activity, dir);
  else if (key === "created") diff = compareValue(createdMs(a) || null, createdMs(b) || null, dir);
  return diff || byChannelName(a, b) * (key === "name" ? dir : 1);
}

function drawStats() {
  if (!ui.stats) return;
  const all = state.channels.map(flagsOf);
  const count = (key) => all.filter((f) => f[key]).length;
  const defs = [
    ["", "전체", state.channels.length, ""],
    ["ask", "유료 신청", count("ask"), "warn"],
    ["soon", `${SOON_DAYS}일 내 만료`, count("soon"), "warn"],
    ["expired", "만료", count("expired"), "bad"],
    ["suspended", "비활성", count("suspended"), ""]
  ];
  ui.stats.replaceChildren(...defs.map(([key, label, n, tone]) => h("button", {
    type: "button",
    class: `adm-stat${n && tone ? ` ${tone}` : ""}`,
    "aria-pressed": String(state.flag === key),
    onclick: () => { state.flag = key && state.flag !== key ? key : ""; drawStats(); drawTable(); }
  }, h("span", {}, label), h("b", {}, n))));

  const counts = Object.fromEntries(STATUS_LIST.map((id) => [id, 0]));
  all.forEach((f) => { counts[f.plan.status] += 1; });
  ui.grade.replaceChildren(
    h("option", { value: "all" }, "전체 등급"),
    ...STATUS_LIST.map((id) => h("option", { value: id }, `${STATUS_LABEL[id]} ${counts[id]}`)));
  ui.grade.value = state.grade;
}

function sortHead(key, label, cls = "") {
  const on = state.sort.key === key;
  return h("th", { class: cls, "aria-sort": on ? (state.sort.dir > 0 ? "ascending" : "descending") : "none" },
    h("button", {
      type: "button",
      class: "adm-sort",
      onclick: () => {
        state.sort = { key, dir: on ? -state.sort.dir : DESC_FIRST.includes(key) ? -1 : 1 };
        drawTable();
      }
    }, label, h("i", {}, on ? (state.sort.dir > 0 ? "▲" : "▼") : "")));
}

function drawTable() {
  if (!ui.table) return;
  const rows = state.channels.filter(matches).sort(compare);
  ui.count.textContent = `${rows.length} / ${state.channels.length}`;

  ui.urgent?.setAttribute("aria-pressed", String(state.sort.key === "urgent"));

  const head = h("thead", {}, h("tr", {},
    sortHead("name", "채널"),
    h("th", { class: "opt" }, "소유자"),
    sortHead("members", "멤버", "r"),
    sortHead("activity", "최근 활동"),
    sortHead("grade", "등급"),
    sortHead("ends", "만료"),
    h("th", { class: "opt" }, "기능"),
    sortHead("created", "생성일", "opt")));

  const body = h("tbody", {}, rows.length
    ? rows.map((channel) => {
      const f = flagsOf(channel);
      const stat = state.stats.get(channel.id);
      const features = [channel.bingoEnabled === true ? "빙고" : "", channel.killEnabled === true ? "킬내기" : ""].filter(Boolean).join(" · ") || "—";
      const left = remainText(f.plan);
      const open = () => select(channel.id);
      return h("tr", {
        class: `row${state.selected === channel.id ? " on" : ""}${f.suspended ? " off" : ""}`,
        tabindex: "0",
        "data-id": channel.id,
        onclick: open,
        onkeydown: (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); } }
      },
      h("td", { class: "name" }, h("b", {}, channel.name || "이름 없음"),
        f.ask ? h("span", { class: "adm-flag ask" }, "신청") : null,
        f.suspended ? h("span", { class: "adm-flag off" }, "비활성") : null),
      h("td", { class: "owner opt" }, ownerText(channel)),
      h("td", { class: "num r" }, numText(stat?.members)),
      h("td", { class: "num", title: stat?.activity ? dayText(stat.activity) : null }, activityText(stat?.activity)),
      h("td", {}, gradeTag(f.plan)),
      h("td", { class: "num" },
        f.plan.free ? "—" : f.plan.endsAt === null ? "무기한" : dayText(f.plan.endsAt),
        left !== "—" ? h("span", { class: `adm-left${f.soon ? " soon" : ""}${left === "지남" ? " over" : ""}` }, left) : null),
      h("td", { class: "opt" }, features),
      h("td", { class: "num opt" }, createdMs(channel) ? dayText(createdMs(channel)) : "—"));
    })
    : h("tr", {}, h("td", { colspan: "8", class: "adm-none" }, "없음")));

  ui.table.replaceChildren(head, body);
}

function drawChannels() {
  const search = h("input", {
    type: "search", placeholder: "채널 · 소유자 검색", "aria-label": "채널 또는 소유자 검색", autocomplete: "off", value: state.search,
    oninput: (event) => { state.search = event.target.value.trim(); drawTable(); }
  });
  ui.grade = h("select", { "aria-label": "등급", onchange: (event) => { state.grade = event.target.value; drawTable(); } });
  ui.stats = h("div", { class: "adm-stats", role: "group", "aria-label": "처리할 일" });
  ui.count = h("span", { class: "adm-count" });
  ui.busy = h("span", { class: "adm-count adm-busy", role: "status" });
  ui.urgent = h("button", {
    type: "button", class: "adm-btn", "aria-pressed": String(state.sort.key === "urgent"),
    onclick: () => { state.sort = { key: "urgent", dir: 1 }; drawTable(); }
  }, "급한 순");
  ui.table = h("table", { class: "adm-table", "aria-label": "채널 목록" });
  ui.panel = h("aside", { class: "adm-panel hidden", "aria-label": "채널 상세" });
  ui.split = h("div", { class: "adm-split" },
    h("div", { class: "adm-table-wrap" }, ui.table),
    ui.panel);

  const refresh = h("button", { type: "button", class: "adm-btn", onclick: async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try { await reload(); toast("새로 불러왔습니다."); } catch (error) { console.error(error); toast(act.adminError(error, "불러오지 못했습니다."), true); }
    button.disabled = false;
  } }, "새로고침");

  bodyHost.replaceChildren(
    ui.stats,
    h("div", { class: "adm-tools" }, search, ui.grade, ui.urgent, ui.count, ui.busy, h("span", { class: "adm-grow" }), refresh,
      can("create") ? h("button", { type: "button", class: "adm-btn primary", onclick: () => select("new") }, "채널 생성") : null),
    ui.split);

  drawStats();
  drawTable();
  drawBusy();
  drawPanel();
}

function drawBusy() {
  if (ui.busy) ui.busy.textContent = state.statsBusy ? "현황 불러오는 중" : "";
}

/* 멤버 수·마지막 활동은 채널마다 따로 읽어야 해서 표를 먼저 그리고 뒤에서 채운다. */
let statsRun = 0;

async function loadStats() {
  const run = ++statsRun;
  state.statsBusy = true;
  drawBusy();
  const fresh = new Map();
  try {
    await act.loadChannelStats(state.channels, (id, stat) => fresh.set(id, stat));
  } catch (error) {
    console.error("채널 현황 불러오기 실패", error);
  }
  if (run !== statsRun) return;
  state.stats = fresh;
  state.statsBusy = false;
  drawBusy();
  if (ui.table && state.section === "channels") drawTable();
}

/* 상세 패널의 현황(대기·진행 중 숫자)은 채널을 열 때 한 번만 읽어 둔다. */
const detailJobs = new Map();

function detailFor(channel) {
  if (!detailJobs.has(channel.id)) {
    detailJobs.set(channel.id, act.loadChannelDetail(channel).then((detail) => {
      state.detail.set(channel.id, detail);
      return detail;
    }));
  }
  return detailJobs.get(channel.id);
}

function forgetDetail(id) {
  detailJobs.delete(id);
  state.detail.delete(id);
}

/* ---------- 선택 ---------- */

async function select(target, opts = {}) {
  if (target === "new" && !can("create")) return;
  if (target === state.selected && !opts.force) return;
  if (!await confirmDiscard()) return;
  state.selected = target;
  state.approve = Boolean(opts.approve);
  if (target !== "new") { state.newOwner = ""; state.newRequest = ""; }
  drawTable();
  drawPanel();
  ui.panel?.scrollTo?.(0, 0);
}

function closePanel() {
  select(null);
}

function drawPanel() {
  if (!ui.panel) return;
  panel = { dirty: () => false, refreshAsk: () => {} };
  const open = state.selected !== null;
  ui.split.classList.toggle("has-panel", open);
  ui.panel.classList.toggle("hidden", !open);
  if (!open) { ui.panel.replaceChildren(); return; }
  if (state.selected === "new") { drawCreatePanel(); return; }

  const channel = state.channels.find((item) => item.id === state.selected);
  if (!channel) { state.selected = null; drawPanel(); return; }
  drawEditPanel(channel, { approve: state.approve });
}

function panelHead(title, sub) {
  return h("div", { class: "adm-panel-head" },
    h("div", {}, h("h2", {}, title), sub ? h("p", {}, sub) : null),
    h("button", { type: "button", class: "adm-close", "aria-label": "닫기", onclick: closePanel }, "×"));
}

/* ---------- 채널 수정 ---------- */

function drawEditPanel(channel, { approve = false } = {}) {
  const before = planInfo(channel);
  const raw = STATUS_LIST.includes(channel.subscriptionStatus) ? channel.subscriptionStatus : "beta";
  const initial = {
    name: channel.name || "",
    status: channel.status === "suspended" ? "suspended" : "active",
    bingo: channel.bingoEnabled === true,
    kill: channel.killEnabled === true,
    grade: before.status,
    date: before.endsAt !== null && before.status !== "free" ? dayText(before.endsAt) : ""
  };
  const form = { ...initial };
  let kept = { bingo: initial.bingo, kill: initial.kill };
  let busy = false;
  let approving = false;
  const editable = can("edit");   // 채널 수정을 쓸 수 없으면 값은 보이지만 고칠 수 없다
  const mayAsk = can("requests");

  const needsDate = () => form.grade !== "free" && form.grade !== "expired";
  const dirty = () => JSON.stringify(form) !== JSON.stringify(initial);

  const message = h("p", { class: "adm-msg", role: "alert" });
  const say = (text, ok = false) => { message.textContent = text; message.classList.toggle("ok", ok); };

  const nameInput = h("input", { type: "text", maxlength: "40", value: form.name, "aria-label": "채널 이름", oninput: (event) => { form.name = event.target.value; say(""); refresh(); } });
  const statusSeg = h("div", { class: "adm-seg", role: "group", "aria-label": "상태" });
  const bingoBox = h("input", { type: "checkbox", onchange: (event) => { form.bingo = event.target.checked; say(""); refresh(); } });
  const killBox = h("input", { type: "checkbox", onchange: (event) => { form.kill = event.target.checked; say(""); refresh(); } });
  const gradeSeg = h("div", { class: "adm-seg", role: "group", "aria-label": "등급" });
  const dateInput = h("input", { type: "date", "aria-label": "만료일", oninput: (event) => { form.date = event.target.value; say(""); refresh(); } });
  const chips = h("div", { class: "adm-chips" });
  const preview = h("p", { class: "adm-preview", "aria-live": "polite" });
  const save = h("button", { type: "button", class: "adm-btn primary", onclick: onSave }, "저장");
  const askHost = h("div");
  const factsHost = h("div", { class: "adm-facts" });

  // 현황: 멤버·대기·진행 중 숫자는 열 때 읽어 오고, 읽기 전에는 "—"로 둔다.
  function drawFacts() {
    const detail = state.detail.get(channel.id);
    const stat = state.stats.get(channel.id);
    const cell = (label, value, tone = "", title = "") => h("div", { class: `f${tone ? ` ${tone}` : ""}`, title: title || null }, h("span", {}, label), h("b", {}, value));
    const created = createdMs(channel);
    const owner = ownerOf(channel);
    factsHost.replaceChildren(
      cell("멤버", numText(detail?.members ?? stat?.members)),
      cell("승인 대기", numText(detail?.pending), detail?.pending > 0 ? "warn" : ""),
      cell("진행 중 빙고방", channel.bingoEnabled === true ? numText(detail?.bingo) : "—"),
      cell("진행 중 킬내기", channel.killEnabled === true ? numText(detail?.kill) : "—"),
      cell("최근 활동", activityText(stat?.activity), "", stat?.activity ? dayText(stat.activity) : ""),
      cell("생성일", created ? dayText(created) : "—"),
      owner?.email
        ? h("div", { class: "f wide" }, h("span", {}, "소유자 이메일"), h("em", {}, owner.email),
          h("button", { type: "button", class: "adm-btn sm", onclick: () => copyText(owner.email) }, "복사"))
        : null);
  }

  function applyApprove() {
    // 신청한 등급(Basic → lite, Pro → active)으로 맞춘다.
    const grade = REQUEST_GRADE[requestTier(state.planReq.get(channel.id))];
    form.grade = grade;
    if (before.free || before.expired || before.endsAt === null || before.endsAt <= Date.now() || before.status !== grade) {
      form.date = dayText(addPeriod(startOfToday(), DEFAULT_PERIOD[grade]));
    }
    approving = true;
    say("");
    refresh();
  }

  async function rejectAsk() {
    const ok = await showConfirm(`${channel.name || "이 채널"}의 유료 신청을 거절할까요?`, { title: "유료 신청 거절", confirmText: "거절", danger: true });
    if (!ok) return;
    try {
      await act.deletePlanRequest(channel.id);
      toast("신청을 거절했습니다.");
    } catch (error) {
      console.error("신청 거절 실패", error);
      say(act.adminError(error, "거절하지 못했습니다."));
    }
  }

  function drawAsk() {
    const request = state.planReq.get(channel.id);
    if (!request) { askHost.replaceChildren(); return; }
    askHost.replaceChildren(h("div", { class: "adm-ask" },
      h("b", {}, askLabel(request)),
      h("span", {}, `${request.requesterName || "—"} · ${askedText(request)}`),
      h("span", { class: "adm-grow" }),
      approving
        ? h("em", {}, "승인 준비됨")
        : [editable && mayAsk ? h("button", { type: "button", class: "adm-btn sm primary", onclick: applyApprove }, "승인") : null,
          mayAsk ? h("button", { type: "button", class: "adm-btn sm", onclick: rejectAsk }, "거절") : null]));
  }
  panel.refreshAsk = drawAsk;

  function refresh() {
    statusSeg.replaceChildren(...[["active", "활성"], ["suspended", "비활성"]].map(([id, label]) => h("button", {
      type: "button", "aria-pressed": String(form.status === id), disabled: busy || !editable,
      onclick: () => {
        if (form.status === id) return;
        if (id === "suspended") {
          kept = { bingo: form.bingo, kill: form.kill };
          form.bingo = false;
          form.kill = false;
        } else {
          form.bingo = kept.bingo || (!kept.bingo && !kept.kill);
          form.kill = kept.kill;
        }
        form.status = id;
        say("");
        refresh();
      }
    }, label)));

    const off = form.status === "suspended";
    bingoBox.checked = form.bingo;
    killBox.checked = form.kill;
    bingoBox.disabled = off || busy || !editable;
    killBox.disabled = off || busy || !editable;

    gradeSeg.replaceChildren(...STATUS_LIST.map((id) => h("button", {
      type: "button", class: id, "aria-pressed": String(form.grade === id), disabled: busy || !editable,
      onclick: () => {
        form.grade = id;
        if (id === "free") form.date = "";
        else if (id === "expired") form.date = before.endsAt !== null && before.status !== "free" ? dayText(before.endsAt) : "";
        else if (DEFAULT_PERIOD[id] && !form.date) form.date = dayText(addPeriod(startOfToday(), DEFAULT_PERIOD[id]));
        say("");
        refresh();
      }
    }, STATUS_LABEL[id])));

    dateInput.value = form.date;
    dateInput.disabled = !needsDate() || busy || !editable;
    chips.replaceChildren(
      ...PERIODS.map(([label, period]) => h("button", {
        type: "button", class: "adm-btn sm", disabled: !needsDate() || busy || !editable,
        onclick: () => {
          const current = inputMs(form.date);
          form.date = dayText(addPeriod(Number.isFinite(current) && current > startOfToday() ? current : startOfToday(), period));
          say("");
          refresh();
        }
      }, label)),
      h("button", { type: "button", class: "adm-btn sm", disabled: !needsDate() || !form.date || busy || !editable, onclick: () => { form.date = ""; refresh(); } }, "무기한"));

    preview.textContent = [STATUS_LABEL[form.grade], needsDate() ? (form.date ? `${form.date}까지` : "무기한") : ""].filter(Boolean).join(" · ");
    nameInput.disabled = busy || !editable;
    save.disabled = busy || !dirty();
    save.textContent = busy ? "저장 중..." : "저장";
    drawAsk();
  }

  async function onSave() {
    say("");
    const nameCheck = validateChannelName(form.name);
    if (!nameCheck.ok) { say(nameCheck.message); nameInput.focus(); return; }
    if (form.status === "active" && !form.bingo && !form.kill) { say("빙고와 킬내기 중 하나는 선택해 주세요."); return; }

    // 등급과 만료일을 건드리지 않았으면 저장된 값을 그대로 둔다. (날짜가 지나 만료로 보이던 채널의 이름만 고칠 때)
    const same = form.grade === initial.grade && form.date === initial.date;
    const grade = same ? raw : form.grade;
    let endsAt = null;
    if (same || form.grade === "expired") endsAt = channel.subscriptionEndsAt ?? null;
    else if (needsDate() && form.date) {
      const ms = inputMs(form.date);
      if (!Number.isFinite(ms)) { say("만료일을 확인해 주세요."); return; }
      if (form.grade !== "beta" && ms < startOfToday()) { say("만료일은 오늘 이후여야 합니다."); return; }
      endsAt = Timestamp.fromDate(new Date(`${form.date}T23:59:59`));
    }

    if (channel.status !== "suspended" && form.status === "suspended") {
      const ok = await showConfirm(`${channel.name || "이 채널"}을 비활성화할까요? 모든 사용자의 이용이 중지됩니다.`, { title: "채널 비활성화", confirmText: "비활성화", danger: true });
      if (!ok) return;
    }

    busy = true;
    refresh();
    try {
      const local = await act.saveChannel(channel, { name: nameCheck.name, status: form.status, grade, endsAt, bingoEnabled: form.bingo, killEnabled: form.kill });
      Object.assign(channel, local);
      // 신청한 등급 이상으로 올렸으면 기다리던 신청은 끝난 것이므로 지운다. (지우지 못해도 등급은 이미 바뀌었다)
      const asked = state.planReq.get(channel.id);
      const now = planInfo(channel);
      if (asked && !now.free && !now.expired && TIERS.indexOf(now.tier) >= TIERS.indexOf(requestTier(asked))) {
        act.deletePlanRequest(channel.id).catch((error) => console.error("처리한 신청을 지우지 못했습니다", error));
      }
      toast(`${channel.name} · ${planText(planInfo(channel))}`);
      forgetDetail(channel.id);
      drawStats();
      drawTable();
      drawPanel();
    } catch (error) {
      console.error("채널 저장 실패", error);
      busy = false;
      say(act.adminError(error, "저장하지 못했습니다."));
      refresh();
    }
  }

  const enter = h("button", {
    type: "button", class: "adm-btn", disabled: channel.status !== "active",
    onclick: () => { setCurrentChannelId(state.user.uid, channel.id); location.href = "./app.html"; }
  }, "채널 들어가기");

  const field = (label, ...nodes) => h("div", { class: "adm-field" }, h("span", {}, label), h("div", { class: "adm-ctl" }, nodes));

  ui.panel.replaceChildren(
    panelHead(channel.name || "이름 없음", `소유자 · ${ownerText(channel)}`),
    askHost,
    factsHost,
    h("div", { class: "adm-sec" },
      field("이름", nameInput),
      field("상태", statusSeg),
      field("기능",
        h("label", { class: "adm-check" }, bingoBox, "빙고"),
        h("label", { class: "adm-check" }, killBox, "킬내기"))),
    h("div", { class: "adm-sec" },
      field("등급", gradeSeg),
      field("만료일", dateInput, chips),
      field("요약", preview)),
    h("div", { class: "adm-sec foot" },
      message,
      h("div", { class: "adm-actions" }, editable ? save : null,
        editable ? h("button", { type: "button", class: "adm-btn", onclick: () => openChannelMemberManagement(channel, state.profile) }, "사용자 관리") : null,
        enter)));

  panel.dirty = dirty;
  drawFacts();
  detailFor(channel).then(() => { if (factsHost.isConnected) drawFacts(); });
  if (approve && state.planReq.has(channel.id)) applyApprove(); else refresh();
}

/* ---------- 채널 생성 ---------- */

function drawCreatePanel() {
  const form = { name: "", owner: state.newOwner || "", search: "", bingo: true, kill: false };
  const requestUid = state.newRequest;
  let busy = false;

  const prefill = state.users.find((user) => user.uid === form.owner);
  if (prefill) form.search = prefill.name || prefill.email || "";

  const owned = new Set(state.channels.map((channel) => channel.ownerUid));
  const message = h("p", { class: "adm-msg", role: "alert" });
  const say = (text) => { message.textContent = text; };
  const nameInput = h("input", { type: "text", maxlength: "40", value: form.name, "aria-label": "채널 이름", oninput: (event) => { form.name = event.target.value; say(""); sync(); } });
  const ownerSearch = h("input", {
    type: "search", placeholder: "소유자 검색", "aria-label": "소유자 검색", autocomplete: "off", value: form.search,
    oninput: (event) => { form.search = event.target.value.trim(); drawOwners(); }
  });
  const ownerList = h("div", { class: "adm-owners", role: "listbox", "aria-label": "소유자" });
  const bingoBox = h("input", { type: "checkbox", checked: form.bingo, onchange: (event) => { form.bingo = event.target.checked; say(""); } });
  const killBox = h("input", { type: "checkbox", checked: form.kill, onchange: (event) => { form.kill = event.target.checked; say(""); } });
  const create = h("button", { type: "button", class: "adm-btn primary", onclick: onCreate }, "생성");

  function sync() {
    create.disabled = busy || !form.name.trim() || !form.owner;
  }

  function drawOwners() {
    const term = form.search.toLocaleLowerCase("ko");
    const list = act.ownerCandidates(state.users)
      .filter((user) => !term || `${user.name || ""} ${user.email || ""}`.toLocaleLowerCase("ko").includes(term));
    ownerList.replaceChildren(...(list.length
      ? list.map((user) => h("button", {
        type: "button", role: "option", class: `adm-owner${form.owner === user.uid ? " on" : ""}`,
        "aria-selected": String(form.owner === user.uid), disabled: owned.has(user.uid) || busy,
        onclick: () => { form.owner = user.uid; say(""); drawOwners(); sync(); }
      }, h("b", {}, personName(user)), user.name && user.email ? h("span", {}, user.email) : null, owned.has(user.uid) ? h("em", {}, "소유 중") : null))
      : [h("div", { class: "adm-none" }, "없음")]));
    sync();
  }

  async function onCreate() {
    say("");
    const check = validateChannelName(form.name);
    if (!check.ok) { say(check.message); nameInput.focus(); return; }
    const owner = state.users.find((user) => user.uid === form.owner);
    if (!owner) { say("소유자를 골라 주세요."); return; }
    if (!form.bingo && !form.kill) { say("빙고와 킬내기 중 하나는 선택해 주세요."); return; }

    busy = true;
    create.textContent = "생성 중...";
    sync();
    drawOwners();
    try {
      const created = await act.createChannel({ name: check.name, owner, bingoEnabled: form.bingo, killEnabled: form.kill, requestUid, actorUid: state.user.uid });
      state.channels.push(created);
      state.stats.set(created.id, { members: 1, activity: 0 });
      state.newOwner = "";
      state.newRequest = "";
      state.selected = created.id;
      state.approve = false;
      toast(`${created.name} · 채널을 만들었습니다.`);
      drawStats();
      drawTable();
      drawPanel();
    } catch (error) {
      console.error("채널 생성 실패", error);
      busy = false;
      create.textContent = "생성";
      say(act.adminError(error, "채널을 만들지 못했습니다."));
      drawOwners();
    }
  }

  const field = (label, ...nodes) => h("div", { class: "adm-field" }, h("span", {}, label), h("div", { class: "adm-ctl" }, nodes));

  ui.panel.replaceChildren(
    panelHead("채널 생성"),
    h("div", { class: "adm-sec" },
      field("이름", nameInput),
      field("기능",
        h("label", { class: "adm-check" }, bingoBox, "빙고"),
        h("label", { class: "adm-check" }, killBox, "킬내기"))),
    h("div", { class: "adm-sec" },
      h("div", { class: "adm-field top" }, h("span", {}, "소유자"), h("div", { class: "adm-ctl col" }, ownerSearch, ownerList))),
    h("div", { class: "adm-sec foot" },
      message,
      h("div", { class: "adm-actions" }, create, h("button", { type: "button", class: "adm-btn", onclick: closePanel }, "취소"))));

  panel.dirty = () => Boolean(form.name.trim());
  drawOwners();
  requestAnimationFrame(() => nameInput.focus());
}

/* =====================================================================
   신청 (채널 생성 신청 + 유료 신청을 한 목록에)
===================================================================== */

async function goChannel(id, opts = {}) {
  if (state.section !== "channels") {
    state.section = "channels";
    state.selected = null;
    if (location.hash !== "#channels") history.pushState(null, "", "#channels");
    drawAll();
  }
  state.flag = "";
  state.grade = "all";
  state.search = "";
  await select(id, { ...opts, force: true });
  drawStats();
  drawTable();
  ui.table?.querySelector(`tr[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
}

async function makeFromRequest(request) {
  if (state.channels.some((channel) => channel.ownerUid === request.requesterUid)) {
    toast("이미 채널을 소유한 사용자입니다.", true);
    return;
  }
  if (!act.ownerCandidates(state.users).some((user) => user.uid === request.requesterUid)) {
    toast("신청한 사용자를 소유자 목록에서 찾을 수 없습니다.", true);
    return;
  }
  state.newOwner = request.requesterUid;
  state.newRequest = request.requesterUid;
  await goChannel("new");
}

async function rejectCreation(request) {
  const ok = await showConfirm(`${personName({ name: request.requesterName, email: request.requesterEmail })}님의 채널 생성 신청을 거절할까요?`, { title: "채널 생성 신청 거절", confirmText: "거절", danger: true });
  if (!ok) return;
  try {
    await act.rejectCreationRequest(request, state.user.uid);
    toast("신청을 거절했습니다.");
  } catch (error) {
    console.error("채널 생성 신청 거절 실패", error);
    toast(act.adminError(error, "거절하지 못했습니다."), true);
  }
}

async function rejectPlan(request) {
  const ok = await showConfirm(`${request.channelName || "이 채널"}의 유료 신청을 거절할까요?`, { title: "유료 신청 거절", confirmText: "거절", danger: true });
  if (!ok) return;
  try {
    await act.deletePlanRequest(request.id);
    toast("신청을 거절했습니다.");
  } catch (error) {
    console.error("유료 신청 거절 실패", error);
    toast(act.adminError(error, "거절하지 못했습니다."), true);
  }
}

function drawRequests() {
  ui = {};
  const items = [
    ...state.creation.map((item) => ({ kind: "create", item, at: askedAt(item) })),
    ...state.planList.map((item) => ({ kind: "plan", item, at: askedAt(item) }))
  ].sort((a, b) => b.at - a.at);

  const rows = items.map(({ kind, item }) => {
    if (kind === "create") {
      return h("tr", {},
        h("td", {}, h("span", { class: "adm-kind" }, "채널 생성")),
        h("td", { class: "name" }, h("b", {}, item.requesterName || item.requesterEmail || "이름 없음"),
          item.requesterName && item.requesterEmail ? h("span", { class: "adm-sub" }, item.requesterEmail) : null),
        h("td", { class: "num" }, askedText(item)),
        h("td", { class: "act" },
          can("requests") && can("create") ? h("button", { type: "button", class: "adm-btn sm primary", onclick: () => makeFromRequest(item) }, "채널 만들기") : null,
          can("requests") ? h("button", { type: "button", class: "adm-btn sm", onclick: () => rejectCreation(item) }, "거절") : null));
    }
    const channel = state.channels.find((entry) => entry.id === item.id);
    return h("tr", {},
      h("td", {}, h("span", { class: "adm-kind plan" }, askLabel(item))),
      h("td", { class: "name" }, h("b", {}, channel?.name || item.channelName || "이름 없음"),
        item.requesterName ? h("span", { class: "adm-sub" }, item.requesterName) : null,
        channel ? gradeTag(planInfo(channel)) : null),
      h("td", { class: "num" }, askedText(item)),
      h("td", { class: "act" },
        can("requests") && can("edit") ? h("button", { type: "button", class: "adm-btn sm primary", disabled: !channel, onclick: () => goChannel(item.id, { approve: true }) }, "승인") : null,
        can("requests") ? h("button", { type: "button", class: "adm-btn sm", onclick: () => rejectPlan(item) }, "거절") : null));
  });

  bodyHost.replaceChildren(h("div", { class: "adm-table-wrap" },
    h("table", { class: "adm-table", "aria-label": "신청 목록" },
      h("thead", {}, h("tr", {}, h("th", {}, "구분"), h("th", {}, "대상"), h("th", {}, "신청일"), h("th", { class: "act" }, "처리"))),
      h("tbody", {}, rows.length ? rows : h("tr", {}, h("td", { colspan: "4", class: "adm-none" }, "없음"))))));
}

/* =====================================================================
   관리자 (플랫폼 역할: 개발자 / 플랫폼 관리자)
   역할을 지정·해제하는 것은 개발자만 한다. 플랫폼 관리자에게는 목록만 보인다.
===================================================================== */

let devBusy = false;

const canAssign = () => isTopDeveloper(state.profile);
const KIND_ORDER = { developer: 0, admin: 1 };

async function changeRole(person, kind) {
  if (devBusy || person.uid === state.user.uid || !canAssign()) return;
  const name = personName(person);
  const before = act.platformKind(person);
  const release = kind === "user";
  const ok = await showConfirm(
    release ? `${name}님의 ${act.KIND_LABEL[before]} 역할을 해제할까요?` : `${name}님에게 ${act.KIND_LABEL[kind]} 역할을 줄까요?`,
    { title: release ? "역할 해제" : "역할 지정", confirmText: release ? "해제" : "지정", danger: release });
  if (!ok) return;
  devBusy = true;
  drawDevelopers();
  try {
    await act.setPlatformKind(person.uid, kind);
    person.platformRole = release ? "user" : "developer";
    person.role = person.platformRole;
    person.platformTitle = kind;
    toast(release ? `${act.KIND_LABEL[before]} 역할을 해제했습니다.` : `${act.KIND_LABEL[kind]} 역할을 지정했습니다.`);
  } catch (error) {
    console.error("역할 변경 실패", error);
    toast(act.adminError(error, "저장하지 못했습니다."), true);
  }
  devBusy = false;
  if (state.section === "developers") drawDevelopers();
}

// 플랫폼 관리자가 쓸 수 있는 기능을 하나 켜거나 끈다. 누르면 바로 저장된다.
async function toggleCan(person, key) {
  if (devBusy || !canAssign() || act.platformKind(person) !== "admin") return;
  const now = platformCanList(person);
  const next = PLATFORM_CAN_KEYS.filter((item) => (item === key ? !now.includes(item) : now.includes(item)));
  devBusy = true;
  drawDevelopers();
  try {
    await act.setPlatformCan(person.uid, next);
    person.platformCan = next;
  } catch (error) {
    console.error("기능 변경 실패", error);
    toast(act.adminError(error, "저장하지 못했습니다."), true);
  }
  devBusy = false;
  if (state.section === "developers") drawDevelopers();
}
function drawDevelopers() {
  const keep = ui.devSearch?.value || "";
  const staff = state.users.filter(act.isDeveloperRecord)
    .sort((a, b) => KIND_ORDER[act.platformKind(a)] - KIND_ORDER[act.platformKind(b)] || byName(a, b));

  const personCell = (person) => [h("b", {}, personName(person)), person.name && person.email ? h("span", { class: "adm-sub" }, person.email) : null];
  const assignBtn = (person, kind, danger = false) =>
    h("button", { type: "button", class: `adm-btn sm${danger ? " danger" : ""}`, disabled: devBusy, onclick: () => changeRole(person, kind) },
      danger ? "해제" : `${act.KIND_LABEL[kind]} 지정`);

  const canChips = (person) => {
    const on = platformCanList(person);
    // 역할을 바꿀 수 없는 사람에게는 켜진 기능만 이름표로 보여 준다.
    if (!canAssign()) {
      return on.length
        ? h("div", { class: "adm-chips adm-can", role: "group", "aria-label": "쓸 수 있는 기능" },
          on.map((key) => h("span", { class: "adm-flag" }, act.CAN_LABEL[key])))
        : null;
    }
    return h("div", { class: "adm-chips adm-can", role: "group", "aria-label": "쓸 수 있는 기능" },
      PLATFORM_CAN_KEYS.map((key) => h("button", {
        type: "button", class: "adm-btn sm", "aria-pressed": String(on.includes(key)),
        disabled: devBusy || !canAssign(), onclick: () => toggleCan(person, key)
      }, act.CAN_LABEL[key])));
  };
  const actionsOf = (person) => {
    if (person.uid === state.user.uid) return h("span", { class: "adm-flag me" }, "나");
    if (!canAssign()) return null;
    const other = act.platformKind(person) === "admin" ? "developer" : "admin";
    return [assignBtn(person, other), assignBtn(person, "user", true)];
  };

  const current = h("div", { class: "adm-box" },
    h("div", { class: "adm-box-head" }, "관리자", h("span", { class: "adm-count" }, staff.length)),
    h("table", { class: "adm-table", "aria-label": "관리자 목록" },
      h("thead", {}, h("tr", {}, h("th", {}, "이름"), h("th", {}, "역할"), h("th", { class: "act" }, ""))),
      h("tbody", {}, staff.length ? staff.map((person) => {
        const kind = act.platformKind(person);
        return h("tr", {},
          h("td", { class: "name" }, personCell(person), kind === "admin" ? canChips(person) : null),
          h("td", {}, h("span", { class: `adm-kind${kind === "admin" ? " staff" : ""}` }, act.KIND_LABEL[kind])),
          h("td", { class: "act" }, actionsOf(person)));
      })
        : h("tr", {}, h("td", { class: "adm-none" }, "없음")))));

  if (!canAssign()) {
    ui.devSearch = null;
    bodyHost.replaceChildren(h("div", { class: "adm-one" }, current));
    return;
  }

  const results = h("div", { class: "adm-results" });
  const search = h("input", {
    type: "search", placeholder: "이름 · 이메일 검색", "aria-label": "이름 또는 이메일 검색", autocomplete: "off", value: keep,
    oninput: () => drawResults()
  });
  ui.devSearch = search;

  function drawResults() {
    const term = search.value.trim().toLocaleLowerCase("ko");
    if (!term) { results.replaceChildren(); return; }
    const found = state.users
      .filter((person) => !act.isDeveloperRecord(person) && `${person.name || ""} ${person.email || ""}`.toLocaleLowerCase("ko").includes(term))
      .sort(byName);
    results.replaceChildren(h("table", { class: "adm-table", "aria-label": "검색 결과" },
      h("tbody", {}, found.length ? found.slice(0, 12).map((person) => h("tr", {},
        h("td", { class: "name" }, personCell(person)),
        h("td", {}, h("span", { class: "adm-sub none" }, "일반")),
        h("td", { class: "act" }, assignBtn(person, "admin"), assignBtn(person, "developer"))))
        : h("tr", {}, h("td", { class: "adm-none" }, "없음")))));
  }

  bodyHost.replaceChildren(h("div", { class: "adm-two" },
    current,
    h("div", { class: "adm-box" },
      h("div", { class: "adm-box-head" }, "역할 지정"),
      h("div", { class: "adm-box-tools" }, search),
      results)));
  drawResults();
}
/* =====================================================================
   불러오기와 시작
===================================================================== */

async function reload() {
  const [channels, users] = await Promise.all([act.loadChannels(), act.loadUsers()]);
  state.channels = channels;
  state.users = users;
  state.owners = new Map(users.map((user) => [user.uid, user]));
  if (state.selected && state.selected !== "new" && !channels.some((channel) => channel.id === state.selected)) state.selected = null;
  detailJobs.clear();
  state.detail.clear();
  if (ui.table && state.section === "channels") {
    drawStats();
    drawTable();
    if (!panel.dirty()) drawPanel();
  }
  loadStats();
}

function startWatchers() {
  act.watchCreationRequests((list) => {
    state.creation = list;
    drawNav();
    if (state.section === "requests") drawRequests();
  });
  act.watchPlanRequests((list) => {
    state.planList = list;
    state.planReq = new Map(list.map((item) => [item.id, item]));
    drawNav();
    if (state.section === "requests") drawRequests();
    else if (state.section === "channels") {
      drawStats();
      drawTable();
      panel.refreshAsk();
    }
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || state.section !== "channels" || state.selected === null) return;
  if (document.body.classList.contains("modal-open")) return;
  const asking = document.getElementById("hnsiteDialog");
  if (asking && !asking.classList.contains("hidden")) return;
  closePanel();
});

window.addEventListener("hashchange", async () => {
  const next = sectionFromHash();
  if (next === state.section || !state.user) return;
  if (!await confirmDiscard()) { history.replaceState(null, "", `#${state.section}`); return; }
  state.section = next;
  state.selected = null;
  panel = { dirty: () => false, refreshAsk: () => {} };
  drawAll();
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("./index.html");
  try {
    const profile = await loadPlatformProfile(user);
    if (!isDeveloper(profile)) return location.replace("./channels.html");
    state.user = user;
    state.profile = profile;
    setTopbarContext({ user, profile, context: null });
    document.getElementById("userEmail").textContent = user.email || "";
    const badge = document.getElementById("roleBadge");
    badge.textContent = platformRoleLabel(profile);
    badge.dataset.role = "developer";

    state.section = sectionFromHash();
    await reload();
    startWatchers();
    drawAll();
    loadingPanel.classList.add("hidden");
    content.classList.remove("hidden");
  } catch (error) {
    console.error(error);
    loadingPanel.replaceChildren(
      h("h2", {}, "열 수 없습니다."),
      h("p", {}, act.adminError(error, "플랫폼 정보를 불러오지 못했습니다.")),
      h("a", { class: "service-button inline-button", href: "./channels.html" }, "채널 목록으로"));
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  await signOut(auth);
  location.replace("./index.html");
});
