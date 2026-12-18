// 플랫폼 관리(개발자 전용): 채널 · 신청 · 개발자를 한 화면에서 일하듯 다룬다.
// 팝업 없이 표 + 오른쪽 상세 패널로 처리한다. 쓰기 작업은 admin-actions.js에 있다.

import { auth } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { Timestamp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { setTopbarContext } from "./topbar-menu.js";
import { isDeveloper, loadPlatformProfile, setCurrentChannelId } from "./channel-context.js";
import { showConfirm } from "./ui-dialog.js";
import { openChannelMemberManagement } from "./channel-members.js";
import { validateChannelName } from "./name-registry.js";
import { STATUS_LABEL, STATUS_LIST, planInfo, planText } from "./plan.js";
import * as act from "./admin-actions.js";

const SECTIONS = [["channels", "채널"], ["requests", "신청"], ["developers", "개발자"]];
const PERIODS = [["+14일", { days: 14 }], ["+1개월", { months: 1 }], ["+3개월", { months: 3 }], ["+6개월", { months: 6 }], ["+1년", { months: 12 }]];
const DEFAULT_PERIOD = { trial: { days: 14 }, active: { months: 1 } };
const SOON_DAYS = 7;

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
  sort: { key: "name", dir: 1 },
  selected: null,          // 채널 id | "new" | null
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

function compare(a, b) {
  const { key, dir } = state.sort;
  const pa = planInfo(a);
  const pb = planInfo(b);
  let diff = 0;
  if (key === "grade") diff = GRADE_RANK[pa.status] - GRADE_RANK[pb.status];
  else if (key === "ends") {
    const ea = pa.endsAt ?? Infinity;
    const eb = pb.endsAt ?? Infinity;
    diff = ea === eb ? 0 : ea < eb ? -1 : 1;
  }
  if (diff) return diff * dir;
  return String(a.name || "").localeCompare(String(b.name || ""), "ko") * dir;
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
        state.sort = { key, dir: on ? -state.sort.dir : 1 };
        drawTable();
      }
    }, label, h("i", {}, on ? (state.sort.dir > 0 ? "▲" : "▼") : "")));
}

function drawTable() {
  if (!ui.table) return;
  const rows = state.channels.filter(matches).sort(compare);
  ui.count.textContent = `${rows.length} / ${state.channels.length}`;

  const head = h("thead", {}, h("tr", {},
    sortHead("name", "채널"),
    h("th", {}, "소유자"),
    h("th", { class: "opt" }, "기능"),
    sortHead("grade", "등급"),
    sortHead("ends", "만료일"),
    h("th", { class: "opt" }, "남은 기간")));

  const body = h("tbody", {}, rows.length
    ? rows.map((channel) => {
      const f = flagsOf(channel);
      const features = [channel.bingoEnabled === true ? "빙고" : "", channel.killEnabled === true ? "킬내기" : ""].filter(Boolean).join(" · ") || "—";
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
      h("td", { class: "owner" }, ownerText(channel)),
      h("td", { class: "opt" }, features),
      h("td", {}, gradeTag(f.plan)),
      h("td", { class: "num" }, f.plan.free ? "—" : f.plan.endsAt === null ? "무기한" : dayText(f.plan.endsAt)),
      h("td", { class: `num opt${f.soon ? " soon" : ""}` }, remainText(f.plan)));
    })
    : h("tr", {}, h("td", { colspan: "6", class: "adm-none" }, "없음")));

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
    h("div", { class: "adm-tools" }, search, ui.grade, ui.count, h("span", { class: "adm-grow" }), refresh,
      h("button", { type: "button", class: "adm-btn primary", onclick: () => select("new") }, "채널 생성")),
    ui.split);

  drawStats();
  drawTable();
  drawPanel();
}

/* ---------- 선택 ---------- */

async function select(target, opts = {}) {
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

  function applyApprove() {
    form.grade = "active";
    if (before.free || before.expired || before.endsAt === null || before.endsAt <= Date.now()) {
      form.date = dayText(addPeriod(startOfToday(), DEFAULT_PERIOD.active));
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
      h("b", {}, "유료 신청"),
      h("span", {}, `${request.requesterName || "—"} · ${askedText(request)}`),
      h("span", { class: "adm-grow" }),
      approving
        ? h("em", {}, "승인 준비됨")
        : [h("button", { type: "button", class: "adm-btn sm primary", onclick: applyApprove }, "승인"),
          h("button", { type: "button", class: "adm-btn sm", onclick: rejectAsk }, "거절")]));
  }
  panel.refreshAsk = drawAsk;

  function refresh() {
    statusSeg.replaceChildren(...[["active", "활성"], ["suspended", "비활성"]].map(([id, label]) => h("button", {
      type: "button", "aria-pressed": String(form.status === id), disabled: busy,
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
    bingoBox.disabled = off || busy;
    killBox.disabled = off || busy;

    gradeSeg.replaceChildren(...STATUS_LIST.map((id) => h("button", {
      type: "button", class: id, "aria-pressed": String(form.grade === id), disabled: busy,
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
    dateInput.disabled = !needsDate() || busy;
    chips.replaceChildren(
      ...PERIODS.map(([label, period]) => h("button", {
        type: "button", class: "adm-btn sm", disabled: !needsDate() || busy,
        onclick: () => {
          const current = inputMs(form.date);
          form.date = dayText(addPeriod(Number.isFinite(current) && current > startOfToday() ? current : startOfToday(), period));
          say("");
          refresh();
        }
      }, label)),
      h("button", { type: "button", class: "adm-btn sm", disabled: !needsDate() || !form.date || busy, onclick: () => { form.date = ""; refresh(); } }, "무기한"));

    preview.textContent = [STATUS_LABEL[form.grade], needsDate() ? (form.date ? `${form.date}까지` : "무기한") : ""].filter(Boolean).join(" · ");
    nameInput.disabled = busy;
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
      // 유료로 올렸으면 기다리던 신청은 끝난 것이므로 지운다. (지우지 못해도 등급은 이미 바뀌었다)
      if (state.planReq.has(channel.id) && ["beta", "trial", "active"].includes(grade)) {
        act.deletePlanRequest(channel.id).catch((error) => console.error("처리한 신청을 지우지 못했습니다", error));
      }
      toast(`${channel.name} · ${planText(planInfo(channel))}`);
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
      h("div", { class: "adm-actions" }, save,
        h("button", { type: "button", class: "adm-btn", onclick: () => openChannelMemberManagement(channel, state.profile) }, "사용자 관리"),
        enter)));

  panel.dirty = dirty;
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
          h("button", { type: "button", class: "adm-btn sm primary", onclick: () => makeFromRequest(item) }, "채널 만들기"),
          h("button", { type: "button", class: "adm-btn sm", onclick: () => rejectCreation(item) }, "거절")));
    }
    const channel = state.channels.find((entry) => entry.id === item.id);
    return h("tr", {},
      h("td", {}, h("span", { class: "adm-kind plan" }, "유료 신청")),
      h("td", { class: "name" }, h("b", {}, channel?.name || item.channelName || "이름 없음"),
        item.requesterName ? h("span", { class: "adm-sub" }, item.requesterName) : null,
        channel ? gradeTag(planInfo(channel)) : null),
      h("td", { class: "num" }, askedText(item)),
      h("td", { class: "act" },
        h("button", { type: "button", class: "adm-btn sm primary", disabled: !channel, onclick: () => goChannel(item.id, { approve: true }) }, "승인"),
        h("button", { type: "button", class: "adm-btn sm", onclick: () => rejectPlan(item) }, "거절")));
  });

  bodyHost.replaceChildren(h("div", { class: "adm-table-wrap" },
    h("table", { class: "adm-table", "aria-label": "신청 목록" },
      h("thead", {}, h("tr", {}, h("th", {}, "구분"), h("th", {}, "대상"), h("th", {}, "신청일"), h("th", { class: "act" }, "처리"))),
      h("tbody", {}, rows.length ? rows : h("tr", {}, h("td", { colspan: "4", class: "adm-none" }, "없음"))))));
}

/* =====================================================================
   개발자
===================================================================== */

let devBusy = false;

async function changeRole(person, role) {
  if (devBusy || person.uid === state.user.uid) return;
  const promote = role === "developer";
  const ok = await showConfirm(
    promote ? `${personName(person)}님을 개발자로 등록할까요?` : `${personName(person)}님의 개발자 등록을 해제할까요?`,
    { title: promote ? "개발자 등록" : "개발자 해제", confirmText: promote ? "등록" : "해제", danger: !promote });
  if (!ok) return;
  devBusy = true;
  drawDevelopers();
  try {
    await act.setDeveloperRole(person.uid, role);
    person.platformRole = role;
    person.role = role;
    toast(promote ? "개발자로 등록했습니다." : "개발자 등록을 해제했습니다.");
  } catch (error) {
    console.error("개발자 등록 변경 실패", error);
    toast(act.adminError(error, "저장하지 못했습니다."), true);
  }
  devBusy = false;
  if (state.section === "developers") drawDevelopers();
}

function drawDevelopers() {
  const keep = ui.devSearch?.value || "";
  const developers = state.users.filter(act.isDeveloperRecord).sort(byName);

  const personCell = (person) => [h("b", {}, personName(person)), person.name && person.email ? h("span", { class: "adm-sub" }, person.email) : null];

  const current = h("div", { class: "adm-box" },
    h("div", { class: "adm-box-head" }, "개발자", h("span", { class: "adm-count" }, developers.length)),
    h("table", { class: "adm-table", "aria-label": "개발자 목록" },
      h("tbody", {}, developers.length ? developers.map((person) => h("tr", {},
        h("td", { class: "name" }, personCell(person)),
        h("td", { class: "act" }, person.uid === state.user.uid
          ? h("span", { class: "adm-flag me" }, "나")
          : h("button", { type: "button", class: "adm-btn sm danger", disabled: devBusy, onclick: () => changeRole(person, "user") }, "해제"))))
        : h("tr", {}, h("td", { class: "adm-none" }, "없음")))));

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
        h("td", { class: "act" }, h("button", { type: "button", class: "adm-btn sm", disabled: devBusy, onclick: () => changeRole(person, "developer") }, "개발자로 등록"))))
        : h("tr", {}, h("td", { class: "adm-none" }, "없음")))));
  }

  bodyHost.replaceChildren(h("div", { class: "adm-two" },
    current,
    h("div", { class: "adm-box" },
      h("div", { class: "adm-box-head" }, "등록"),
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
  if (ui.table && state.section === "channels") {
    drawStats();
    drawTable();
    if (!panel.dirty()) drawPanel();
  }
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
    badge.textContent = "개발자";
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
