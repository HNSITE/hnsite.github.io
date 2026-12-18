// 킬내기 진입점: 로그인·채널 확인, 데이터 구독, 화면 전환

import { auth } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { firebaseErrorMessage } from "../error-messages.js";
import { initChannelMemberApproval } from "../channel-members.js";
import { initDeveloperChannelTools } from "../developer-channel-tools.js";
import { initChannelOwnerTools } from "../channel-owner-tools.js";
import { setTopbarContext } from "../topbar-menu.js";
import { planInfo, planText } from "../plan.js";
import {
  displayRole, isChannelManager, isDeveloper, loadCurrentChannelContext, loadPlatformProfile, resolvedFeatureAccess,
  watchCurrentChannelAccess
} from "../channel-context.js";
import * as store from "./store.js";
import { h } from "./ui.js";
import { homeView } from "./home.js";
import { sheetView } from "./sheet.js";
import { setupView } from "./setup.js";
import { operateView } from "./operate.js";
import { rosterView } from "./roster.js";
import { settingsView } from "./settings.js";
import { matchView, recordView } from "./history.js";
import { teamsView } from "./teams.js";

const loadingPanel = document.getElementById("loadingPanel");
const content = document.getElementById("featureContent");
const nav = document.getElementById("killNav");
const viewRoot = document.getElementById("killView");

const loaded = new Set();
const teamCache = {};
const teamStops = {};
let stoppers = [];
let memberStop = null;
let view = null;
let viewKey = "";
let queued = false;
let navPage = null;
let channelDoc = null;

const app = {
  channelId: "", uid: "", userName: "", isManager: false, canWrite: false,
  // 무료·유료 등급과 한도. 채널 문서가 바뀌면 바로 따라 바뀐다.
  get plan() { return planInfo(channelDoc); },
  settingsRaw: null, settings: store.withDefaults(null), roster: {}, state: { activeMatchId: null }, publicDoc: { enabled: false }, matches: [],
  get ready() { return ["settings", "roster", "state", "matches"].every((key) => loaded.has(key)); },
  match: (mid) => app.matches.find((m) => m.id === mid) || null,
  members: null,
  // 채널 사용자 목록은 관리자 화면에서 처음 필요할 때만 읽는다.
  watchMembers() {
    if (!memberStop && app.isManager) memberStop = store.watchMembers((list) => { app.members = list; changed(); });
  },
  teams(mid) {
    if (mid && !teamStops[mid]) {
      teamStops[mid] = store.watchTeams(mid, (list) => { teamCache[mid] = list; changed(); });
    }
    return teamCache[mid];
  },
  myPid: () => Object.entries(app.roster).find(([, p]) => p.uid === app.uid)?.[0] || null,
  activePids() {
    const teams = teamCache[app.state.activeMatchId] || [];
    return new Set(teams.flatMap((t) => t.players.filter(Boolean).map((p) => p.pid)));
  },
  boardUrl: (query = "&bg=clear") => new URL(`./board.html?c=${encodeURIComponent(app.channelId)}${query}`, location.href).href,
  go(path) {
    if (location.hash === `#/${path}`) route();
    else location.hash = `#/${path}`;
  }
};

function changed() {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    drawNav();
    if (app.ready && location.hash.startsWith("#/sheet") && !viewKey.startsWith("sheet/")) route();
    else view?.update();
  }, 0);
}

function myTeam() {
  const mid = app.state.activeMatchId;
  const pid = app.myPid();
  return mid && pid ? app.teams(mid)?.find((t) => t.players.some((p) => p?.pid === pid)) : null;
}

// PC에서는 킬내기 메뉴를 왼쪽 메뉴의 '킬내기' 아래로 옮기고, 좁은 화면에서는 본문 위에 둔다.
const sideMenu = window.matchMedia("(min-width:1024px)");

function placeNav() {
  const links = document.getElementById("topbarPrimaryLinks");
  if (sideMenu.matches && links) {
    if (links.nextElementSibling !== nav) links.after(nav);
  } else if (nav.parentElement !== content) {
    content.prepend(nav);
  }
}
sideMenu.addEventListener("change", placeNav);

function drawNav() {
  placeNav();
  const [page] = location.hash.replace(/^#\//, "").split("/");
  const mine = myTeam();
  const item = (path, label, pages) => h("button", { type: "button", class: pages.includes(page || "home") ? "on" : "", onclick: () => app.go(path) }, label);
  nav.replaceChildren(...[
    h("b", { class: "k-side-title" }, "킬내기"),
    item("home", "경기 현황", ["home"]),
    mine || (app.isManager && app.state.activeMatchId) ? item("sheet", mine ? "내 팀 시트" : "팀 시트", ["sheet"]) : null,
    app.state.activeMatchId ? item("teams", "팀 보기", ["teams"]) : null,
    item("record", "기록·전적", ["record", "match"]),
    ...(app.isManager ? [
      h("small", { class: "k-side-label" }, "관리"),
      item("operate", "경기 운영", ["operate", "setup"]), item("roster", "명단·티어", ["roster"]), item("settings", "설정", ["settings"]),
      h("a", { class: `k-side-label k-plan ${app.plan.status}`, href: "./pricing.html" }, `이용 등급 · ${planText(app.plan)}`)
    ] : [])
  ].filter(Boolean));
  // 좁은 화면에서는 메뉴가 옆으로 밀리므로, 화면을 옮길 때만 현재 항목이 보이게 맞춘다.
  if (page !== navPage) {
    navPage = page;
    const on = nav.querySelector(".on");
    if (on) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  }
}

// 화면 제목. 시트·팀 보기·결과 화면은 자체 제목이 있다.
const PAGE_HEADS = {
  home: "경기 현황",
  record: "기록·전적",
  operate: "경기 운영",
  roster: "명단·티어",
  settings: "설정",
  setup: "회차 준비"
};

function route() {
  let [page = "home", a, b] = location.hash.replace(/^#\//, "").split("/");
  if (!page) page = "home";

  if (page === "sheet" && !a) {
    const mid = app.state.activeMatchId;
    const teams = mid ? app.teams(mid) : null;
    const target = myTeam() || (app.isManager ? teams?.[0] : null);
    if (target) return location.replace(`#/sheet/${mid}/${target.id}`);
    if (!app.ready || (mid && !teams)) return;
    return location.replace("#/home");
  }

  const key = [page, a, b].filter(Boolean).join("/");
  drawNav();
  if (key === viewKey) { view?.update(); return; }
  view?.destroy();
  viewKey = key;
  viewRoot.replaceChildren();
  const host = h("div", { class: `k-view k-${page}` });
  const head = PAGE_HEADS[page];
  if (head) viewRoot.append(h("header", { class: "page-head" }, h("div", {}, h("h1", {}, head))));
  viewRoot.append(host);
  const views = {
    home: () => homeView(app, host),
    sheet: () => sheetView(app, host, { matchId: a, teamId: b }),
    setup: () => setupView(app, host, { matchId: a }),
    operate: () => operateView(app, host),
    roster: () => rosterView(app, host),
    settings: () => settingsView(app, host),
    teams: () => teamsView(app, host),
    record: () => recordView(app, host),
    match: () => matchView(app, host, { matchId: a })
  };
  view = (views[page] || views.home)();
}

function subscribe() {
  const mark = (key) => { loaded.add(key); changed(); };
  stoppers = [
    store.watchSettings((data) => { app.settingsRaw = data; app.settings = store.withDefaults(data); mark("settings"); }),
    store.watchRoster((data) => { app.roster = data; mark("roster"); }),
    store.watchState((data) => { app.state = data; if (data.activeMatchId) app.teams(data.activeMatchId); mark("state"); }),
    store.watchPublic((data) => { app.publicDoc = data; changed(); }),
    store.watchMatches((list) => { app.matches = list; mark("matches"); })
  ];
}

function stopAll() {
  view?.destroy();
  view = null;
  viewKey = "";
  stoppers.forEach((stop) => stop());
  memberStop?.();
  Object.values(teamStops).forEach((stop) => stop());
}

let stopAccess = null;
let started = false;

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("./index.html");
  if (started) return;
  started = true;
  try {
    const profile = await loadPlatformProfile(user);
    const context = await loadCurrentChannelContext(user, profile);
    setTopbarContext({ user, profile, context });
    await initDeveloperChannelTools(user, profile, context);
    initChannelOwnerTools(user, profile, context);
    stopAccess = watchCurrentChannelAccess(user, profile, context, { feature: "kill" });
    initChannelMemberApproval(context);
    const access = resolvedFeatureAccess(context, "kill");
    if (access === "none") throw new Error("이 메뉴에 접근할 권한이 없습니다.");

    document.getElementById("userEmail").textContent = user.email || "";
    document.getElementById("currentChannelName").textContent = context.channel.name || "HNSITE";
    const badge = document.getElementById("roleBadge");
    badge.textContent = displayRole(context);
    badge.dataset.role = isDeveloper(profile) ? "developer" : context.member.role;

    Object.assign(app, {
      channelId: context.channelId,
      uid: user.uid,
      userName: profile.name || user.displayName || "사용자",
      isManager: isChannelManager(context),
      canWrite: access === "write"
    });
    store.configure(context.channelId, {
      uid: user.uid,
      get name() { return profile.name || user.displayName || "사용자"; }
    });
    channelDoc = context.channel;
    window.addEventListener("hnsite:channel-updated", (event) => {
      channelDoc = event.detail?.channel || context.channel;
      changed();
    });
    window.addEventListener("hnsite:membership-updated", () => {
      app.isManager = isChannelManager(context);
      app.canWrite = resolvedFeatureAccess(context, "kill") === "write";
      changed();
    });
    window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

    loadingPanel.classList.add("hidden");
    content.classList.remove("hidden");
    subscribe();
    route();
  } catch (error) {
    console.error(error);
    if (["NO_CHANNEL", "CHANNEL_NOT_FOUND", "CHANNEL_INACTIVE"].includes(error.code)) return location.replace("./channels.html");
    loadingPanel.replaceChildren(
      h("h2", {}, "접근할 수 없습니다."),
      h("p", {}, firebaseErrorMessage(error, error.message || "이 메뉴에 접근할 수 없습니다.")),
      h("a", { class: "service-button inline-button", href: "./app.html" }, "메인으로 돌아가기"));
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  stopAccess?.();
  stopAll();
  await signOut(auth);
  location.replace("./index.html");
});
