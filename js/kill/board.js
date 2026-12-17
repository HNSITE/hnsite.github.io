// 로그인 없이 보는 순위표 (OBS 브라우저 소스 / 시청자용)

import { db } from "../firebase-config.js";
import { collection, doc, onSnapshot } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { num, rankTeams } from "./calc.js";
import { h } from "./ui.js";

const params = new URLSearchParams(location.search);
const channelId = params.get("c") || "";
const mode = params.get("view") || "team"; // team | player | rotate
const metric = params.get("metric") || "kills";
const limit = Number(params.get("top")) || 0;
const seconds = Math.max(5, Number(params.get("sec")) || 15);
document.body.classList.toggle("clear", params.get("bg") === "clear");
document.body.classList.toggle("narrow", params.get("layout") === "narrow");

const host = document.getElementById("board");
let board = null;
let match = null;
let teams = null;
let matchId = "";
let stops = [];
let showPlayers = mode === "player";
let lastRanks = new Map();

const METRICS = {
  kills: ["킬", (p) => p.kills],
  damage: ["딜량", (p) => p.damage],
  kd: ["K/D", (p) => p.kills / Math.max(1, p.deaths)],
  chickens: ["치킨", (p) => p.chickens],
  survive: ["생존", (p) => p.rounds - p.deaths],
  rounds: ["경기", (p) => p.rounds]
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

function row(key, rank, name, cells, extra = "") {
  const before = lastRanks.get(key);
  const changed = Boolean(before && rank && before !== rank);
  if (changed) moves.set(key, { diff: before - rank, at: Date.now() });
  const move = moves.get(key);
  const badge = move && Date.now() - move.at < 60000
    ? h("i", { class: `move ${move.diff > 0 ? "up" : "down"}` }, `${move.diff > 0 ? "▲" : "▼"}${Math.abs(move.diff)}`) : null;
  return h("tr", { class: `${changed ? (rank < before ? "up" : "down") : ""} ${rank === 1 ? "first" : ""} ${extra}` },
    h("td", { class: "place" }, rank ?? "서렌"), h("td", { class: "name" }, name, badge), cells);
}

const head = (columns) => h("thead", {}, h("tr", {}, columns.map(([text, cls]) => h("th", { class: cls }, text))));

function draw() {
  if (!board) return;
  if (!match || !teams) return message("경기 대기 중");
  if (!["active", "ended"].includes(match.status)) return message("경기 대기 중");
  const ended = match.status === "ended";
  const ranks = new Map();
  let table;
  let note;
  if (showPlayers) {
    const [label] = METRICS[metric] || METRICS.kills;
    note = ended ? "최종 결과" : `개인 ${label} 순위`;
    table = h("table", {}, head([["순위", "place"], ["닉네임", "name"], ["팀", "sub"], ["경기", "extra"], [label, ""]]),
      h("tbody", {}, playerRows(match.rules).map((p) => {
        ranks.set(p.key, p.rank);
        return row(p.key, p.rank, p.name, [h("td", { class: "sub" }, p.team), h("td", { class: "extra" }, p.rounds), h("td", { class: "main" }, p.value)]);
      })));
  } else {
    const list = rankTeams(teams, match.rules).slice(0, limit || undefined);
    const targets = [...new Set(list.map((item) => item.score.target))].sort((a, b) => a - b);
    const rounds = Math.max(0, ...list.map((item) => item.score.rounds));
    const goal = targets.length > 1 ? `${targets[0]}~${targets[targets.length - 1]}점` : `${targets[0] ?? 0}점`;
    note = ended ? "최종 결과" : `목표 ${goal} · ${rounds}라운드 진행 중`;
    table = h("table", {}, head([["순위", "place"], ["팀", "name"], ["목표까지", "bar"], ["치킨", "extra"], ["점수", ""]]),
      h("tbody", {}, list.map(({ team, score, rank }) => {
        ranks.set(team.id, rank);
        const width = Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100));
        return row(team.id, rank, [team.name, score.reached && team.state !== "surrendered" ? h("em", {}, "🎯 달성") : null], [
          h("td", { class: "bar" }, h("div", { role: "img", "aria-label": `목표의 ${Math.round(width)}%` }, h("i", { style: `width:${width}%` }))),
          h("td", { class: "extra" }, score.chickens),
          h("td", { class: "main" }, score.score, targets.length > 1 ? h("small", {}, `/${score.target}`) : null)
        ], team.state === "surrendered" ? "out" : "");
      })));
  }
  lastRanks = new Map([...lastRanks, ...ranks]);
  const title = `${match.title} ${ended ? "순위" : showPlayers ? "개인 순위" : "실시간 순위"}`;
  host.replaceChildren(h("header", {}, h("h1", {}, title), h("span", {}, note)), table);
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

if (mode === "rotate") setInterval(() => { showPlayers = !showPlayers; lastRanks = new Map(); moves.clear(); draw(); }, seconds * 1000);

if (!channelId) message("주소에 채널 정보가 없습니다.");
else {
  onSnapshot(doc(db, "channels", channelId, "kill", "public"), (snap) => {
    board = snap.exists() ? snap.data() : null;
    if (!board?.enabled) { watchMatch(""); board = null; return message("지금은 공개하지 않는 순위표입니다."); }
    watchMatch(board.activeMatchId || board.lastMatchId || "");
    draw();
  }, () => {
    watchMatch("");
    board = null;
    message("지금은 공개하지 않는 순위표입니다.");
  });
}
