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

function row(key, rank, cells, extra = "") {
  const before = lastRanks.get(key);
  const move = before && rank && before !== rank ? (rank < before ? "up" : "down") : "";
  return h("tr", { class: `${move} ${rank === 1 ? "first" : ""} ${extra}` },
    h("td", { class: "place" }, rank ?? "서렌", move ? h("i", {}, move === "up" ? "▲" : "▼") : null), cells);
}

function draw() {
  if (!board) return;
  if (!match || !teams) return message("경기 대기 중");
  if (!["active", "ended"].includes(match.status)) return message("경기 대기 중");
  const ended = match.status === "ended";
  const title = h("header", {}, h("b", {}, match.title), h("span", {}, ended ? "최종 결과" : showPlayers ? `개인 ${(METRICS[metric] || METRICS.kills)[0]} 순위` : "실시간 팀 순위"));
  const ranks = new Map();
  let table;
  if (showPlayers) {
    const [label] = METRICS[metric] || METRICS.kills;
    table = h("table", {}, h("thead", {}, h("tr", {}, ["순위", "닉네임", "팀", label, "경기"].map((x) => h("th", {}, x)))),
      h("tbody", {}, playerRows(match.rules).map((p) => {
        ranks.set(p.key, p.rank);
        return row(p.key, p.rank, [h("td", { class: "name" }, p.name), h("td", { class: "sub" }, p.team), h("td", { class: "main" }, p.value), h("td", {}, p.rounds)]);
      })));
  } else {
    const list = rankTeams(teams, match.rules).slice(0, limit || undefined);
    table = h("table", {}, h("thead", {}, h("tr", {}, ["순위", "팀", "점수/목표", "달성률", "치킨", "킬", "경기"].map((x) => h("th", {}, x)))),
      h("tbody", {}, list.map(({ team, score, rank }) => {
        ranks.set(team.id, rank);
        return row(team.id, rank, [
          h("td", { class: "name" }, team.name, score.reached && team.state !== "surrendered" ? h("em", {}, " 🎯 달성") : null),
          h("td", { class: "main" }, score.score, h("small", {}, `/${score.target}`)),
          h("td", {}, `${score.pct.toFixed(2)}%`), h("td", {}, score.chickens), h("td", {}, score.kills), h("td", {}, score.rounds)
        ], team.state === "surrendered" ? "out" : "");
      })));
  }
  lastRanks = new Map([...lastRanks, ...ranks]);
  host.replaceChildren(title, table);
}

function watchMatch(id) {
  if (id === matchId) return;
  stops.forEach((stop) => stop());
  stops = [];
  matchId = id;
  match = null;
  teams = null;
  lastRanks = new Map();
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

if (mode === "rotate") setInterval(() => { showPlayers = !showPlayers; lastRanks = new Map(); draw(); }, seconds * 1000);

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
