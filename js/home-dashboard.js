// 홈 화면: 진행 중인 경기, 내 빙고방, 실시간 순위를 한눈에 보여 준다.

import { db } from "./firebase-config.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { archiveRoomStorageKey, currentRoomStorageKey, isChannelManager, resolvedFeatureAccess } from "./channel-context.js";
import * as store from "./kill/store.js";
import { MODE_LABEL, rankTeams } from "./kill/calc.js";
import { h } from "./kill/ui.js";
import { boardProgress, miniBoard } from "./bingo-mini.js";

let stops = [];

export function stopHomeDashboard() {
  stops.forEach((stop) => stop());
  stops = [];
}

export function initHomeDashboard({ user, profile, context }) {
  const root = document.getElementById("homeDashboard");
  if (!root) return;
  stopHomeDashboard();

  const killOn = resolvedFeatureAccess(context, "kill") !== "none";
  const bingoOn = resolvedFeatureAccess(context, "bingo") !== "none";
  const match = h("section", { class: "home-card home-match" });
  const bingo = h("section", { class: "home-card home-bingo" });
  const rank = h("section", { class: "home-card home-rank hidden" });
  root.replaceChildren(...[killOn ? match : null, bingoOn ? bingo : null, killOn ? rank : null].filter(Boolean));

  if (killOn) watchMatch({ user, profile, context, match, rank });
  if (bingoOn) loadBingo({ user, context, root: bingo });
}

function watchMatch({ user, profile, context, match, rank }) {
  store.configure(context.channelId, { uid: user.uid, name: profile.name || "사용자" });
  const data = { state: undefined, matches: undefined, roster: undefined, teams: undefined };
  let teamsOf = "";
  let stopTeams = null;

  const draw = () => {
    if (data.state === undefined || data.matches === undefined || data.roster === undefined) {
      match.replaceChildren(h("p", { class: "muted" }, "경기 정보를 불러오는 중입니다…"));
      return;
    }
    const active = data.matches.find((m) => m.id === data.state.activeMatchId && m.status === "active");
    if (!active) {
      rank.classList.add("hidden");
      match.replaceChildren(
        h("h2", {}, "킬내기"),
        h("p", { class: "muted" }, "지금 진행 중인 회차가 없습니다."),
        h("a", { class: "home-link", href: "./kill.html#/record" }, "기록·전적 보기 ›"));
      return;
    }

    const teams = data.teams || [];
    const pid = Object.entries(data.roster).find(([, p]) => p.uid === user.uid)?.[0];
    const rows = rankTeams(teams, active.rules);
    const mine = pid ? rows.find((row) => row.team.players.some((p) => p?.pid === pid)) : null;
    const head = [
      h("p", { class: "home-live" }, "● 진행 중"),
      h("p", { class: "home-title" }, `${active.title} · ${MODE_LABEL[active.rules.mode]}`)
    ];

    if (mine) {
      const { score, target } = mine.score;
      const width = Math.max(0, Math.min(100, (score / (target || 1)) * 100));
      match.replaceChildren(
        ...head,
        h("h2", {}, mine.team.name),
        h("div", { class: "home-score" },
          h("b", {}, score), h("span", {}, `/ ${target}점`),
          h("strong", {}, mine.rank ? `${mine.rank}위` : "서렌")),
        h("span", { class: "home-bar", role: "img", "aria-label": `목표의 ${Math.round(width)}%` }, h("i", { style: `width:${width}%` })),
        h("a", { class: "home-main", href: "./kill.html#/sheet" }, "점수 입력하기"));
    } else {
      match.replaceChildren(
        ...head,
        h("p", { class: "muted" }, data.teams ? `${teams.length}팀이 경기 중입니다.` : "팀을 불러오는 중입니다…"),
        h("a", { class: "home-main", href: "./kill.html#/teams" }, "팀 보기"),
        isChannelManager(context) ? h("a", { class: "home-link", href: "./kill.html#/operate" }, "경기 운영 ›") : "");
    }

    rank.classList.toggle("hidden", !rows.length);
    const top = rows.slice(0, 3);
    if (mine && !top.includes(mine)) top.push(mine);
    rank.replaceChildren(
      h("div", { class: "home-head" }, h("h2", {}, "실시간 순위"), h("a", { class: "home-link", href: "./kill.html#/home" }, "전체 ›")),
      h("ol", {}, top.map((row) => h("li", { class: row === mine ? "me" : "" },
        h("i", {}, row.rank ?? "—"),
        h("span", {}, row.team.name, row === mine ? h("em", {}, "내 팀") : null),
        h("b", {}, `${row.score.score}점`)))));
  };

  const watchTeamsOf = (mid) => {
    if (mid === teamsOf) return;
    stopTeams?.();
    teamsOf = mid;
    data.teams = undefined;
    stopTeams = mid ? store.watchTeams(mid, (list) => { data.teams = list; draw(); }) : null;
  };

  stops.push(
    store.watchState((state) => { data.state = state; watchTeamsOf(state.activeMatchId || ""); draw(); }),
    store.watchMatches((list) => { data.matches = list; draw(); }),
    store.watchRoster((roster) => { data.roster = roster; draw(); }),
    () => stopTeams?.());
  draw();
}

/* ---------- 내 빙고방 ---------- */

async function loadBingo({ user, context, root }) {
  const channel = ["channels", context.channelId];
  const rooms = collection(db, ...channel, "bingoRooms");
  root.replaceChildren(h("h2", {}, "내 빙고방"), h("p", { class: "muted" }, "불러오는 중입니다…"));

  try {
    const [owned, invited] = await Promise.all([
      getDocs(query(rooms, where("ownerUid", "==", user.uid))),
      getDocs(query(rooms, where("participantUids", "array-contains", user.uid)))
    ]);
    const mine = new Map([...owned.docs, ...invited.docs].map((item) => [item.id, { id: item.id, ...item.data() }]));
    const when = (room) => room.updatedAt?.toMillis?.() || room.createdAt?.toMillis?.() || 0;
    const room = [...mine.values()].filter((item) => item.status !== "closed").sort((a, b) => when(b) - when(a))[0];

    if (!room) {
      root.replaceChildren(
        h("h2", {}, "내 빙고방"),
        h("p", { class: "muted" }, "참여 중인 빙고방이 없습니다."),
        h("a", { class: "home-link", href: "./bingo.html" }, "빙고 보러 가기 ›"));
      return;
    }

    const board = await getDoc(doc(db, ...channel, "bingoBoards", room.id)).catch(() => null);
    const progress = boardProgress(room, board?.exists() ? board.data() : null);
    root.replaceChildren(
      h("h2", {}, "내 빙고방"),
      h("a", {
        class: "home-room",
        href: "./bingo-room.html",
        onclick: () => {
          sessionStorage.setItem(currentRoomStorageKey(context.channelId), room.id);
          sessionStorage.removeItem(archiveRoomStorageKey(context.channelId));
        }
      },
      miniBoard(progress),
      h("span", {}, h("b", {}, room.name), h("small", {}, `${progress.completed}줄 완성 · ${progress.checked.size}/${progress.total}칸`)),
      h("em", { "aria-hidden": "true" }, "›")));
  } catch (error) {
    console.error("홈 빙고방 조회 실패", error);
    root.replaceChildren(h("h2", {}, "내 빙고방"), h("p", { class: "muted" }, "빙고방을 불러오지 못했습니다."),
      h("a", { class: "home-link", href: "./bingo.html" }, "빙고 보러 가기 ›"));
  }
}
