// 킬내기 진입점: 로그인·채널 확인, 데이터 구독, 화면 전환

import { auth } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { firebaseErrorMessage } from "../error-messages.js";
import { initChannelMemberApproval } from "../channel-members.js";
import { initDeveloperChannelTools } from "../developer-channel-tools.js";
import { initChannelOwnerTools } from "../channel-owner-tools.js";
import { setTopbarContext } from "../topbar-menu.js";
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
let view = null;
let viewKey = "";
let queued = false;

const app = {
  channelId: "", uid: "", userName: "", isManager: false, canWrite: false,
  settingsRaw: null, settings: store.withDefaults(null), roster: {}, state: { activeMatchId: null }, publicDoc: { enabled: false }, matches: [],
  get ready() { return ["settings", "roster", "state", "matches"].every((key) => loaded.has(key)); },
  match: (mid) => app.matches.find((m) => m.id === mid) || null,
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

function drawNav() {
  const [page] = location.hash.replace(/^#\//, "").split("/");
  const mine = myTeam();
  const item = (path, label, pages) => h("button", { type: "button", class: pages.includes(page || "home") ? "on" : "", onclick: () => app.go(path) }, label);
  const dark = document.body.dataset.theme === "dark";
  nav.replaceChildren(
    item("home", "홈", ["home"]),
    mine || (app.isManager && app.state.activeMatchId) ? item("sheet", mine ? "내 팀 시트" : "팀 시트", ["sheet"]) : "",
    app.state.activeMatchId ? item("teams", "팀 보기", ["teams"]) : "",
    item("record", "기록·전적", ["record", "match"]),
    ...(app.isManager ? [item("operate", "경기 운영", ["operate", "setup"]), item("roster", "명단·티어", ["roster"]), item("settings", "설정", ["settings"])] : []),
    h("span", { class: "k-grow" }),
    h("button", { type: "button", "aria-pressed": String(dark), onclick: () => setTheme(dark ? "light" : "dark") }, dark ? "☀ 밝게" : "🌙 어둡게")
  );
}

function setTheme(theme) {
  document.body.dataset.theme = theme;
  localStorage.setItem("hnsiteKillTheme", theme);
  drawNav();
}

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
  Object.values(teamStops).forEach((stop) => stop());
}

document.body.dataset.theme = localStorage.getItem("hnsiteKillTheme") || "light";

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
