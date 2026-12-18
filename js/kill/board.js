// 로그인 없이 보는 순위표 (OBS 브라우저 소스 / 시청자용)

import { db } from "../firebase-config.js";
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { num, rankTeams } from "./calc.js";
import { h } from "./ui.js";

const params = new URLSearchParams(location.search);
const channelId = params.get("c") || "";
const clear = params.get("bg") === "clear";
// 방송용(배경 없음) 주소는, 주소에 적지 않은 것을 사이트에서 고른 대로 보여 준다. 시청자 주소는 팀 순위 그대로다.
const followView = clear && !params.get("view");
const followLayout = clear && !params.get("layout");
const CHOICES = { team: ["team", "kills"], kills: ["player", "kills"], damage: ["player", "damage"], rotate: ["rotate", "kills"] };
let mode = params.get("view") || "team"; // team | player | rotate
let metric = params.get("metric") || "kills";
const limit = Number(params.get("top")) || 0;
const seconds = Math.max(5, Number(params.get("sec")) || 15);
document.body.classList.toggle("clear", clear);
document.body.classList.toggle("narrow", params.get("layout") === "narrow");

const host = document.getElementById("board");
let board = null;
let match = null;
let teams = null;
let matchId = "";
let stops = [];
let showPlayers = mode === "player";
let lastRanks = new Map();
let rotation = 0;

// [이름, 값 계산, 숫자 옆에 붙일 단위] — 숫자만 덩그러니 있으면 무슨 숫자인지 모른다.
const METRICS = {
  kills: ["킬", (p) => p.kills, "킬"],
  damage: ["딜량", (p) => p.damage, "딜"],
  kd: ["K/D", (p) => p.kills / Math.max(1, p.deaths), ""],
  chickens: ["치킨", (p) => p.chickens, "회"],
  survive: ["생존", (p) => p.rounds - p.deaths, "라운드"],
  rounds: ["경기", (p) => p.rounds, "경기"]
};

const message = (text) => host.replaceChildren(h("p", { class: "b-wait" }, text));

function playerRows(rules) {
  const [, value] = METRICS[metric] || METRICS.kills;
  const list = teams.flatMap((team) => team.players.map((player, i) => {
    if (!player) return null;
    const own = team.stats?.p?.[i] || {};
    return {
      key: player.pid, name: player.name, team: team.name, kills: num(own.k), damage: num(own.d), deaths: num(own.x),
      rounds: num(team.stats?.rounds), chickens: num(team.stats?.chickenBR) + num(team.stats?.chickenSN)
    };
  }).filter((p) => p && p.rounds >= 1)).sort((a, b) => value(b) - value(a));
  list.forEach((row, i) => {
    row.rank = i > 0 && value(list[i - 1]) === value(row) ? list[i - 1].rank : i + 1;
    row.value = metric === "kd" ? (!row.deaths && row.kills ? "PERFECT" : value(row).toFixed(2)) : value(row);
  });
  const top = limit || 10;
  return list.filter((row) => row.rank <= top);
}

// 순위가 바뀐 팀은 1분 동안 "▲1"처럼 변동 폭을 보여 준다.
const moves = new Map();

function row(key, rank, { name, mark, sub, bar, note, value, lead }, extra = "") {
  const before = lastRanks.get(key);
  const changed = Boolean(before && rank && before !== rank);
  if (changed) moves.set(key, { diff: before - rank, at: Date.now() });
  const move = moves.get(key);
  const badge = move && Date.now() - move.at < 60000
    ? h("i", { class: `move ${move.diff > 0 ? "up" : "down"}` }, `${move.diff > 0 ? "▲" : "▼"}${Math.abs(move.diff)}`) : null;
  // 시작 직후처럼 모두 0이면 1~3위 색을 칠하지 않는다.
  return h("li", { class: `${changed ? (rank < before ? "up" : "down") : ""} ${lead && rank && rank <= 3 ? `r${rank}` : ""} ${extra}` },
    h("span", { class: `place ${rank ? "" : "word"}` }, rank ?? "서렌"),
    h("div", { class: "who" }, h("b", {}, h("span", {}, name), mark, badge), h("small", {}, sub), bar),
    h("span", { class: "extra" }, note),
    h("span", { class: "main" }, value));
}

// 7개가 넘으면 두 줄로 나눠 방송 화면 한 장에 담는다.
const list = (items) => h("ol", { class: items.length > 7 ? "two" : "", style: `--rows:${Math.ceil(items.length / 2)}` }, items);

function draw() {
  if (!board) return;
  if (!match || !teams) return message("경기 대기 중");
  if (!["active", "ended"].includes(match.status)) return message("경기 대기 중");
  const ended = match.status === "ended";
  const ranks = new Map();
  let table;
  let note;
  if (showPlayers) {
    const [label, , unit] = METRICS[metric] || METRICS.kills;
    note = ended ? "최종 결과" : `개인 ${label} 순위`;
    table = list(playerRows(match.rules).map((p) => {
      ranks.set(p.key, p.rank);
      const lead = p.value === "PERFECT" || Number(p.value) > 0;
      return row(p.key, p.rank, { name: p.name, sub: p.team, note: `${p.rounds}경기`, value: [p.value, unit && p.value !== "PERFECT" ? h("small", {}, unit) : null], lead });
    }));
  } else {
    const ranked = rankTeams(teams, match.rules).slice(0, limit || undefined);
    // 목표가 없는 팀(기준 점수 0)은 목표 표시 없이 점수만 보여 준다.
    const targets = [...new Set(ranked.filter((item) => !item.score.open).map((item) => item.score.target))].sort((a, b) => a - b);
    const rounds = Math.max(0, ...ranked.map((item) => item.score.rounds));
    const goal = targets.length > 1 ? `${targets[0]}~${targets[targets.length - 1]}점` : `${targets[0] ?? 0}점`;
    note = ended ? "최종 결과" : `${targets.length ? `목표 ${goal} · ` : ""}${rounds}라운드 진행 중`;
    table = list(ranked.map(({ team, score, rank }) => {
      ranks.set(team.id, rank);
      const width = Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100));
      const done = score.reached && team.state !== "surrendered";
      return row(team.id, rank, {
        name: team.name,
        mark: done ? h("em", {}, "🎯 달성") : null,
        sub: team.players.filter(Boolean).map((p) => p.name).join(" · "),
        bar: score.open ? null : h("div", { class: "bar", role: "img", "aria-label": `목표의 ${Math.round(width)}%` }, h("i", { style: `width:${width}%` })),
        note: score.chickens ? `🍗 ${score.chickens}` : "",
        // 숫자만 있으면 무슨 숫자인지 모르니 단위를 붙인다. 목표가 여럿이면 팀마다 목표도 함께 적는다.
        value: [score.score, h("small", {}, targets.length > 1 && !score.open ? `/${score.target}점` : "점")],
        lead: score.score > 0
      },`${team.state === "surrendered" ? "out" : ""} ${done ? "done" : ""}`);
    }));
  }
  lastRanks = new Map([...lastRanks, ...ranks]);
  const title = `${match.title} ${ended ? "순위" : showPlayers ? "개인 순위" : "실시간 순위"}`;
  host.replaceChildren(h("header", {}, h("span", { class: `state ${ended ? "end" : ""}` }, ended ? "최종" : "LIVE"), h("h1", {}, title), h("span", { class: "note" }, note)), table);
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

function flip() {
  showPlayers = !showPlayers;
  lastRanks = new Map();
  moves.clear();
  draw();
}

function setView(nextMode, nextMetric) {
  if (nextMode !== mode || nextMetric !== metric) {
    mode = nextMode;
    metric = nextMetric;
    showPlayers = mode === "player";
    lastRanks = new Map();
    moves.clear();
  }
  if (mode === "rotate" && !rotation) rotation = setInterval(flip, seconds * 1000);
  else if (mode !== "rotate" && rotation) { clearInterval(rotation); rotation = 0; }
}

setView(mode, metric);

if (!channelId) message("주소에 채널 정보가 없습니다.");
else {
  onSnapshot(doc(db, "channels", channelId, "kill", "public"), (snap) => {
    board = snap.exists() ? snap.data() : null;
    if (!board?.enabled) { watchMatch(""); board = null; return message("지금은 공개하지 않는 순위표입니다."); }
    if (followView) setView(...(CHOICES[board.view] || CHOICES.team));
    if (followLayout) document.body.classList.toggle("narrow", board.layout === "narrow");
    watchMatch(board.activeMatchId || board.lastMatchId || "");
    draw();
  }, () => {
    watchMatch("");
    board = null;
    message("지금은 공개하지 않는 순위표입니다.");
  });
}
