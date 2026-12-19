// 로그인 없이 보는 방송 화면 (OBS 브라우저 소스 / 시청자용). 켜 둔 것만 보여 준다: 실시간순위(팀 순위), 팀정보(방송인 팀의 선수별 점수·감점·순위).

import { db } from "../firebase-config.js";
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { rankTeams } from "./calc.js";
import { h } from "./ui.js";

const params = new URLSearchParams(location.search);
const channelId = params.get("c") || "";
const clear = params.get("bg") === "clear";
// 방송용(배경 없음) 주소는, 주소에 적지 않은 화면 모양을 사이트에서 고른 대로 보여 준다. 시청자 주소는 가로 그대로다.
const followLayout = clear && !params.get("layout");
const limit = Number(params.get("top")) || 0;
// 방송인별 주소: 주소 끝의 pid가 가리키는 선수의 팀을 팀정보에 보여 준다.
const pidParam = params.get("pid") || "";
document.body.classList.toggle("clear", clear);
document.body.classList.toggle("narrow", params.get("layout") === "narrow");

const host = document.getElementById("board");
let board = null;
let match = null;
let teams = null;
let matchId = "";
let stops = [];
let lastRanks = new Map();

const message = (text) => host.replaceChildren(h("p", { class: "b-wait" }, text));

// 순위가 바뀐 팀은 1분 동안 "▲1"처럼 변동 폭을 보여 준다.
// 새 점수가 없어도 1분이 지나면 사라지도록, 가장 먼저 사라질 시각에 화면을 다시 그린다.
const MOVE_MS = 60000;
const moves = new Map();
let expireAt = Infinity;
let expireTimer = 0;

function row(key, rank, { name, mark, sub, bar, note, value, lead, goal }, extra = "") {
  const before = lastRanks.get(key);
  const changed = Boolean(before && rank && before !== rank);
  if (changed) moves.set(key, { diff: before - rank, at: Date.now() });
  const move = moves.get(key);
  const showing = Boolean(move && Date.now() - move.at < MOVE_MS);
  if (showing) expireAt = Math.min(expireAt, move.at + MOVE_MS);
  const badge = showing
    ? h("i", { class: `move ${move.diff > 0 ? "up" : "down"}` }, `${move.diff > 0 ? "▲" : "▼"}${Math.abs(move.diff)}`) : null;
  // 시작 직후처럼 모두 0이면 1~3위 색을 칠하지 않는다.
  return h("li", { class: `${changed ? (rank < before ? "up" : "down") : ""} ${lead && rank && rank <= 3 ? `r${rank}` : ""} ${extra}` },
    h("span", { class: `place ${rank ? "" : "word"}` }, rank ?? "서렌"),
    h("div", { class: "who" }, h("b", {}, h("span", {}, name), mark, badge), h("small", {}, sub), bar),
    h("span", { class: "extra" }, note),
    h("span", { class: `main ${goal ? "goal" : ""}` }, value));
}

// 7개가 넘으면 두 줄, 12개가 넘으면 순위·이름·점수만 있는 간략한 줄, 20개가 넘으면 세 줄로 나눠 방송 화면 한 장에 담는다.
// 아래에 팀정보 칸이 함께 나오면 자리가 모자라서 기준을 절반쯤으로 낮춘다.
const list = (items, withTeam = false) => {
  const [two, brief, three] = withTeam ? [4, 8, 12] : [7, 12, 20];
  const cols = items.length > three ? 3 : items.length > two ? 2 : 1;
  return h("ol", { class: `${cols > 1 ? "two" : ""} ${items.length > brief ? "brief" : ""}`.trim(), style: `--rows:${Math.ceil(items.length / cols)};--cols:${cols}` }, items);
};

const cut = (value) => (value > 0 ? `−${value}` : "0");
const plus = (value) => `+${value}`;

// 방송인 팀 한 칸: 순위, 달성률, 선수별 킬·딜·감점·점수, 팀 전체 가감점.
function teamCard(item) {
  const { team, score, rank } = item;
  const out = team.state === "surrendered";
  const done = score.reached && !out;
  const members = team.players.map((player, i) => {
    if (!player) return null;
    const own = team.stats?.p?.[i] || {};
    const kill = Number(own.k) || 0;
    // 라운드마다 100딜 단위로 버린 값(dp). 예전 기록에는 없어서 총 딜로 계산한다.
    const deal = Number.isFinite(own.dp) ? own.dp : Math.floor((Number(own.d) || 0) / 100);
    const minus = (Number(own.x) || 0) * (Number(player.death) || 0);
    return { name: player.name, kill, deal, minus, total: kill + deal - minus };
  }).filter(Boolean);
  // 선수 점수 합 + 아래 항목들 = 팀 점수가 되도록 점수에 들어가는 항목을 모두 적는다. 치킨은 0회여도 항상 적는다.
  const extras = [
    score.extra ? ["시작 점수", `${plus(score.extra)}점`, "pos"] : null,
    [`🍗 치킨 ${score.chickens}회`, `${score.chickenPoints > 0 ? "+" : ""}${score.chickenPoints}점`, score.chickenPoints > 0 ? "pos" : ""],
    score.bonus ? ["가점", `${plus(score.bonus)}점`, "pos"] : null,
    score.penalty ? ["패널티", `−${score.penalty}점`, "neg"] : null,
    score.botPenalty ? ["봇킬 감점", `−${score.botPenalty}점`, "neg"] : null
  ].filter(Boolean);
  return h("section", { class: `mine ${out ? "out" : ""} ${!out && rank && rank <= 3 && score.score > 0 ? `r${rank}` : ""}` },
    h("div", { class: "mine-head" },
      h("span", { class: `place ${out ? "word" : ""}` }, out ? "서렌" : `${rank}등`),
      h("b", {}, h("span", {}, team.name), done ? h("em", {}, "🎯 달성") : null),
      score.open
        ? h("span", { class: "main" }, score.score, h("small", {}, "점"))
        : h("span", { class: "main goal" }, h("span", { class: "pct" }, h("small", {}, "달성률"), `${score.pct.toFixed(2)}%`), h("small", {}, `${score.score}점 / 목표 ${score.target}점`))),
    h("div", { class: "mine-cols" }, ["선수", "킬 점수", "딜 점수", "사망 감점", "합계"].map((label) => h("span", {}, label))),
    members.map((m) => h("div", { class: "mine-row" },
      h("span", { class: "nm" }, m.name), h("span", {}, m.kill), h("span", {}, m.deal),
      h("span", { class: m.minus ? "neg" : "" }, cut(m.minus)), h("b", {}, m.total))),
    extras.length ? h("div", { class: "mine-foot" }, extras.map(([label, value, kind]) => h("span", { class: kind }, `${label} `, h("b", {}, value)))) : null);
}

function draw() {
  if (!board) return;
  if (!match || !teams) return message("경기 대기 중");
  if (!["active", "ended"].includes(match.status)) return message("경기 대기 중");
  const ended = match.status === "ended";
  const ranks = new Map();
  const all = rankTeams(teams, match.rules);
  const ranked = all.slice(0, limit || undefined);
  // 시작 점수를 빼고 모든 팀의 점수가 0이면 처음 상태다(점수를 전부 지운 경우 포함). 변동 표시와 이전 순위 기록을 지운다.
  const fresh = all.every(({ score }) => score.score === score.extra);
  if (fresh) { moves.clear(); lastRanks = new Map(); }
  expireAt = Infinity;
  clearTimeout(expireTimer);
  const showRank = board.showRank !== false;
  // 방송인 목록(예전 주소는 한 명만 저장). 주소에 방송인이 있으면 그 사람, 없으면 방송인이 딱 한 명일 때만 그 사람의 팀을 보여 준다.
  const streamers = Array.isArray(board.streamers) ? board.streamers : board.teamPid ? [board.teamPid] : [];
  const target = board.showTeam !== true ? "" : pidParam ? (streamers.includes(pidParam) ? pidParam : "") : (streamers.length === 1 ? streamers[0] : "");
  const showTeam = Boolean(target);
  const parts = [];
  if (showRank) {
    // 목표가 없는 팀(기준 점수 0)은 목표 표시 없이 점수만 보여 준다.
    const targets = [...new Set(ranked.filter((item) => !item.score.open).map((item) => item.score.target))].sort((a, b) => a - b);
    const goal = targets.length > 1 ? `${targets[0]}~${targets[targets.length - 1]}점` : `${targets[0] ?? 0}점`;
    // 진행 중인 라운드 수는 보여 주지 않는다. 목표가 있을 때만 목표를 적는다.
    const note = ended ? "최종 결과" : targets.length ? `목표 ${goal}` : "";
    const table = list(ranked.map(({ team, score, rank }) => {
      ranks.set(team.id, rank);
      const width = Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100));
      const done = score.reached && team.state !== "surrendered";
      return row(team.id, rank, {
        name: team.name,
        mark: done ? h("em", {}, "🎯 달성") : null,
        sub: team.players.filter(Boolean).map((p) => p.name).join(" · "),
        bar: score.open ? null : h("div", { class: "bar", role: "img", "aria-label": `목표의 ${Math.round(width)}%` }, h("i", { style: `width:${width}%` })),
        note: score.chickens ? `🍗 ${score.chickens}회` : "",
        // 목표가 있는 팀은 달성률(%)이 순위 기준이라 크게, 점수와 목표는 그 아래에 적는다. 목표가 없는 팀은 점수만 보여 준다.
        value: score.open ? [score.score, h("small", {}, "점")] : [h("span", { class: "pct" }, `${score.pct.toFixed(2)}%`), h("small", {}, `${score.score}점 / 목표 ${score.target}점`)],
        goal: !score.open,
        lead: score.score > 0
      }, `${team.state === "surrendered" ? "out" : ""} ${done ? "done" : ""}`);
    }), showTeam);
    // 처음 상태의 동점 순위는 기억하지 않는다. 첫 점수가 났을 때 뒤처진 팀에 ▼가 붙지 않게.
    lastRanks = fresh ? new Map() : new Map([...lastRanks, ...ranks]);
    const title = `${match.title} ${ended ? "순위" : "실시간 순위"}`;
    parts.push(h("header", {}, h("span", { class: `state ${ended ? "end" : ""}` }, ended ? "최종" : "LIVE"), h("h1", {}, title), note ? h("span", { class: "note" }, note) : null), table);
  }
  if (showTeam) {
    const mine = all.find(({ team }) => team.players.some((player) => player?.pid === target));
    parts.push(mine ? teamCard(mine) : h("section", { class: "mine none" }, h("span", {}, "팀 없음")));
  }
  host.replaceChildren(...parts);
  if (Number.isFinite(expireAt)) expireTimer = setTimeout(draw, Math.max(200, expireAt - Date.now() + 100));
}

function watchMatch(id) {
  if (id === matchId) return;
  stops.forEach((stop) => stop());
  stops = [];
  matchId = id;
  match = null;
  teams = null;
  lastRanks = new Map();
  moves.clear();
  if (!id) return draw();
  const fail = () => { match = null; teams = null; draw(); };
  stops = [
    onSnapshot(doc(db, "channels", channelId, "killMatches", id), (snap) => { match = snap.exists() ? snap.data() : null; draw(); }, fail),
    onSnapshot(collection(db, "channels", channelId, "killMatches", id, "teams"), (snap) => {
      teams = snap.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => a.order - b.order);
      draw();
    }, fail)
  ];
}

if (!channelId) message("주소에 채널 정보가 없습니다.");
else {
  onSnapshot(doc(db, "channels", channelId, "kill", "public"), (snap) => {
    board = snap.exists() ? snap.data() : null;
    if (!board?.enabled) { watchMatch(""); board = null; return message("지금은 공개하지 않는 순위표입니다."); }
    if (followLayout) document.body.classList.toggle("narrow", board.layout === "narrow");
    watchMatch(board.activeMatchId || board.lastMatchId || "");
    draw();
  }, () => {
    watchMatch("");
    board = null;
    message("지금은 공개하지 않는 순위표입니다.");
  });
}
