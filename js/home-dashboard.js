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
  // 빙고방은 소유자·관리자(쓰기 권한)만 만들 수 있으므로 일반 사용자에게는 만들기 버튼을 보이지 않는다.
  const canCreateBingo = bingoOn && isChannelManager(context) && resolvedFeatureAccess(context, "bingo") === "write";
  const match = h("section", { class: "home-card home-match" });
  const bingo = h("section", { class: "home-card home-bingo" });
  const rank = h("section", { class: "home-card home-rank hidden" });
  // 왼쪽은 내 것(내 팀, 내 빙고방), 오른쪽은 전체 순위.
  root.classList.toggle("single", !(killOn && bingoOn));
  root.replaceChildren(
    ...[killOn ? h("div", { class: "home-col" }, match, rank) : null,
      bingoOn ? h("div", { class: "home-col" }, bingo) : null].filter(Boolean));

  const today = new Date().toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "long" });
  const subtitle = document.getElementById("homeSubtitle");
  if (subtitle) subtitle.textContent = `${today} · ${context.channel?.name || "HNSITE"}`;
  document.getElementById("homeActions")?.replaceChildren(...[
    canCreateBingo ? h("a", { class: "page-button", href: "./bingo.html#create" }, "＋ 새 빙고방") : null,
    killOn && isChannelManager(context) ? h("a", { class: "page-button primary", href: "./kill.html#/home" }, "킬내기 관리") : null
  ].filter(Boolean));

  if (killOn) watchMatch({ user, profile, context, match, rank });
  if (bingoOn) loadBingo({ user, context, root: bingo, canCreate: canCreateBingo });
}

const RANK_LIMIT = 12;
const dayText = (value) => (value ? new Date(value).toLocaleDateString("ko-KR", { month: "long", day: "numeric" }) : "");

function rankList(rows, mine) {
  const top = rows.slice(0, RANK_LIMIT);
  if (mine && !top.includes(mine)) top.push(mine);
  return h("ol", {}, top.map((row) => h("li", { class: row === mine ? "me" : "" },
    h("i", {}, row.rank ?? "—"),
    h("span", {}, row.name, row === mine ? h("em", {}, "내 팀") : null, h("small", {}, row.members)),
    h("b", {}, `${row.score}점`, h("small", {}, row.reached ? "목표 달성" : `${Math.max(0, row.target - row.score)}점 남음`)))));
}

function watchMatch({ user, profile, context, match, rank }) {
  store.configure(context.channelId, { uid: user.uid, name: profile.name || "사용자" });
  const data = { state: undefined, matches: undefined, roster: undefined, teams: undefined };
  let teamsOf = "";
  let stopTeams = null;

  const draw = () => {
    if (data.state === undefined || data.matches === undefined || data.roster === undefined) {
      match.replaceChildren(h("p", { class: "muted hn-wait-inline" }, "경기 정보를 불러오는 중입니다…"));
      return;
    }
    const active = data.matches.find((m) => m.id === data.state.activeMatchId && m.status === "active");
    const pid = Object.entries(data.roster).find(([, p]) => p.uid === user.uid)?.[0];
    const manager = isChannelManager(context);
    if (!active) {
      const last = data.matches.filter((m) => m.status === "ended" && m.result).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0))[0];
      const drafts = manager ? data.matches.filter((m) => m.status === "draft").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)) : [];
      const rows = (last?.result.teams || []).map((t) => ({ ...t, members: t.players.map((p) => p.name).join(" · "), me: t.players.some((p) => p.pid === pid) }));
      const mine = rows.find((row) => row.me);
      match.replaceChildren(...[
        h("div", { class: "home-head" }, h("h2", {}, "킬내기"), h("a", { class: "home-link", href: "./kill.html#/record" }, "기록·전적 ›")),
        h("div", { class: "home-idle" },
          h("b", {}, "지금 진행 중인 회차가 없습니다"),
          manager ? h("a", { class: "page-button primary", href: "./kill.html#/home" }, drafts.length ? "새 회차 만들기" : "다음 회차 준비하기") : null),
        drafts.length ? h("div", { class: "home-list" },
          h("p", { class: "home-title" }, `준비 중인 회차 ${drafts.length}개`),
          drafts.slice(0, 3).map((m) => h("a", { class: "home-row", href: `./kill.html#/setup/${m.id}` },
            h("b", {}, m.title),
            h("span", {}, `${MODE_LABEL[m.rules.mode]} · 참가 ${m.candidates?.length || 0}명 · ${m.teams?.length || 0}팀`),
            h("em", {}, "이어서 준비 ›")))) : null
      ].filter(Boolean));
      rank.classList.toggle("hidden", !rows.length);
      if (!rows.length) return;
      const podium = [2, 1, 3].map((place) => [place, rows.filter((row) => row.rank === place)]);
      // replaceChildren은 null을 "null" 글자로 넣으므로 빈 칸은 걸러낸다.
      rank.replaceChildren(...[
        h("div", { class: "home-head" },
          h("div", {}, h("h2", {}, "지난 회차 결과"), h("p", { class: "home-title" }, `${last.title} · ${dayText(last.endedAt)}`)),
          h("a", { class: "home-link", href: `./kill.html#/match/${last.id}` }, "결과 보기 ›")),
        h("div", { class: "home-podium" }, podium.map(([place, list]) => h("div", { class: `place p${place}` },
          h("span", {}, place === 1 ? "🏆 1위" : `${place}위`),
          h("b", {}, list.map((row) => row.name).join(", ") || "—"),
          h("small", {}, list[0] ? `${list[0].score}점` : "")))),
        mine ? h("p", { class: "home-mine" }, `내 팀 ${mine.name} · ${mine.rank ? `${mine.rank}위` : "서렌"} · ${mine.score}점`) : null,
        rows.length > 3 ? rankList(rows, mine) : null
      ].filter(Boolean));
      return;
    }

    const teams = data.teams || [];
    const members = (team) => team.players.filter(Boolean).map((p) => p.name).join(" · ");
    const rows = rankTeams(teams, active.rules).map(({ team, score, rank: place }) => ({
      rank: place, name: team.name, members: members(team), score: score.score, target: score.target, reached: score.reached,
      me: Boolean(pid) && team.players.some((p) => p?.pid === pid)
    }));
    const mine = rows.find((row) => row.me);
    const head = [
      h("p", { class: "home-live" }, "● 진행 중"),
      h("p", { class: "home-title" }, `${active.title} · ${MODE_LABEL[active.rules.mode]}`)
    ];

    if (mine) {
      const width = Math.max(0, Math.min(100, (mine.score / (mine.target || 1)) * 100));
      match.replaceChildren(
        ...head,
        h("div", {}, h("h2", {}, mine.name), h("p", { class: "home-members" }, mine.members)),
        h("div", { class: "home-score" },
          h("b", {}, mine.score), h("span", {}, `/ ${mine.target}점`),
          h("strong", {}, mine.rank ? `${mine.rank}위` : "서렌")),
        h("span", { class: "home-bar", role: "img", "aria-label": `목표의 ${Math.round(width)}%` }, h("i", { style: `width:${width}%` })),
        h("p", { class: "home-title" }, mine.reached ? "🎯 목표를 달성했습니다." : `목표까지 ${Math.max(0, mine.target - mine.score)}점`),
        h("a", { class: "home-main", href: "./kill.html#/sheet" }, "점수 입력하기"),
        h("a", { class: "home-link", href: "./kill.html#/teams" }, "팀 전체 보기 ›"));
    } else {
      match.replaceChildren(
        ...head,
        h("p", { class: data.teams ? "muted" : "muted hn-wait-inline" }, data.teams ? `${teams.length}팀이 경기 중입니다.` : "팀을 불러오는 중입니다…"),
        h("a", { class: "home-main", href: "./kill.html#/teams" }, "팀 보기"),
        manager ? h("a", { class: "home-link", href: "./kill.html#/operate" }, "경기 운영 ›") : "");
    }

    rank.classList.toggle("hidden", !rows.length);
    rank.replaceChildren(
      h("div", { class: "home-head" }, h("h2", {}, "실시간 순위"), h("a", { class: "home-link", href: "./kill.html#/home" }, "자세히 ›")),
      rankList(rows, mine));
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

async function loadBingo({ user, context, root, canCreate }) {
  const channel = ["channels", context.channelId];
  const rooms = collection(db, ...channel, "bingoRooms");
  root.replaceChildren(h("h2", {}, "내 빙고방"), h("p", { class: "muted hn-wait-inline" }, "불러오는 중입니다…"));

  try {
    const [owned, invited] = await Promise.all([
      getDocs(query(rooms, where("ownerUid", "==", user.uid))),
      getDocs(query(rooms, where("participantUids", "array-contains", user.uid)))
    ]);
    const mine = new Map([...owned.docs, ...invited.docs].map((item) => [item.id, { id: item.id, ...item.data() }]));
    const when = (room) => room.updatedAt?.toMillis?.() || room.createdAt?.toMillis?.() || 0;
    const open = [...mine.values()].filter((item) => item.status !== "closed").sort((a, b) => when(b) - when(a));

    if (!open.length) {
      root.replaceChildren(
        h("div", { class: "home-head" }, h("h2", {}, "내 빙고방"), h("a", { class: "home-link", href: "./bingo.html" }, "빙고 목록 ›")),
        h("div", { class: "home-idle" },
          h("span", { class: "empty-art", "aria-hidden": "true" }, Array.from({ length: 9 }, () => h("i", {}))),
          h("b", {}, "참여 중인 빙고방이 없습니다"),
          canCreate ? h("a", { class: "page-button primary", href: "./bingo.html#create" }, "빙고방 만들기") : null));
      return;
    }

    const items = await Promise.all(open.slice(0, 5).map(async (room) => {
      const board = await getDoc(doc(db, ...channel, "bingoBoards", room.id)).catch(() => null);
      const progress = boardProgress(room, board?.exists() ? board.data() : null);
      return h("a", {
        class: "home-room",
        href: "./bingo-room.html",
        onclick: () => {
          sessionStorage.setItem(currentRoomStorageKey(context.channelId), room.id);
          sessionStorage.removeItem(archiveRoomStorageKey(context.channelId));
        }
      },
      miniBoard(progress),
      h("span", {}, h("b", {}, room.name), h("small", {}, `${progress.completed}줄 완성 · ${progress.checked.size}/${progress.total}칸`)),
      h("em", { "aria-hidden": "true" }, "›"));
    }));
    root.replaceChildren(
      h("div", { class: "home-head" }, h("h2", {}, "내 빙고방"), h("a", { class: "home-link", href: "./bingo.html" }, open.length > 5 ? `전체 ${open.length}개 ›` : "전체 ›")),
      ...items);
  } catch (error) {
    console.error("홈 빙고방 조회 실패", error);
    root.replaceChildren(h("h2", {}, "내 빙고방"), h("p", { class: "muted" }, "빙고방을 불러오지 못했습니다."),
      h("a", { class: "home-link", href: "./bingo.html" }, "빙고 보러 가기 ›"));
  }
}
