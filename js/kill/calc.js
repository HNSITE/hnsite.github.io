// 킬내기 점수·순위·맵 계산. DOM이나 Firebase를 쓰지 않는 순수 함수만 둔다.

export const TEAM_SIZE = { duo: 2, squad: 4 };
export const MODE_LABEL = { duo: "듀오", squad: "스쿼드" };
export const GROUP_LABEL = { BR: "배틀로얄", SN: "사녹" };
export const GROUP_SHORT = { BR: "배", SN: "사" };
export const STATUS_LABEL = { draft: "준비", active: "진행 중", ended: "종료", deleted: "삭제됨" };
export const BASE_ROWS = 50;
export const ROW_STEP = 10;
export const MAX_NUMBER = 999999;

export const DEFAULT_RULES = {
  mode: "squad",
  scoreOnly: false, // true면 목표 없이 점수가 높은 팀이 이긴다(회차 단위)
  goalPct: 10000, // 100.00% (소수 둘째 자리까지 정수로 저장)
  minBase: 0,
  chickenBR: 0,
  chickenSN: 0,
  botOn: false,
  botFree: 0,
  botCost: 0,
  rotation: ["BR", "BR", "SN"],
  dupAllowed: true
};

export const DEFAULT_MAPS = [
  { id: "erangel", name: "에란겔", group: "BR", active: true },
  { id: "miramar", name: "미라마", group: "BR", active: true },
  { id: "taego", name: "태이고", group: "BR", active: true },
  { id: "rondo", name: "론도", group: "BR", active: true },
  { id: "vikendi", name: "비켄디", group: "BR", active: false },
  { id: "deston", name: "데스턴", group: "BR", active: false },
  { id: "sanhok", name: "사녹", group: "SN", active: true }
];

export function num(value) {
  return Number.isFinite(value) ? value : 0;
}

export function newId(prefix = "") {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return prefix + Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 14);
}

export function normalizeName(name) {
  return String(name ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("ko-KR");
}

/* ---------- 입력값 ---------- */

// 빈칸은 null, 0 이상의 정수가 아니면 NaN.
export function parseCount(text) {
  const value = String(text ?? "").trim().replace(/,/g, "");
  if (value === "") return null;
  if (!/^\d+$/.test(value)) return NaN;
  const number = Number(value);
  return number <= MAX_NUMBER ? number : NaN;
}

export function parseCheck(text) {
  const value = String(text ?? "").trim().toLowerCase();
  if (["", "0", "false", "x", "n", "-"].includes(value)) return false;
  if (["1", "true", "o", "y", "v", "✓", "✔"].includes(value)) return true;
  return null;
}

/* ---------- 라운드 ---------- */

export function groupOfRound(rotation, n) {
  const list = rotation?.length ? rotation : DEFAULT_RULES.rotation;
  return list[(n - 1) % list.length];
}

export function roundKills(round, players) {
  return players.reduce((sum, player, i) => sum + (player ? num(round?.p?.[i]?.k) : 0), 0);
}

export function roundScore(round, players, rules, group) {
  let kill = 0;
  let damage = 0;
  let death = 0;
  players.forEach((player, i) => {
    if (!player) return;
    const cell = round?.p?.[i] || {};
    kill += num(cell.k);
    damage += Math.floor(num(cell.d) / 100);
    if (cell.x) death += num(player.death);
  });
  const chicken = round?.c ? num(group === "SN" ? rules.chickenSN : rules.chickenBR) : 0;
  const bot = rules.botOn ? Math.max(0, num(round?.b) - num(rules.botFree)) * num(rules.botCost) : 0;
  return { kill, damage, death, chicken, bot, total: kill + damage - death + chicken - bot };
}

export function botExceedsKills(round, players) {
  return num(round?.b) > roundKills(round, players);
}

// 맵은 비어 있는데 무언가 입력된 행 (종료 전 경고 대상)
export function hasPartialInput(round, players) {
  if (!round || round.m) return false;
  if (round.c || Number.isFinite(round.b)) return true;
  return players.some((player, i) => {
    const cell = player && round.p?.[i];
    return Boolean(cell && (cell.x || Number.isFinite(cell.k) || Number.isFinite(cell.d)));
  });
}

export function visibleRows(rounds, stored = BASE_ROWS) {
  let rows = Math.max(BASE_ROWS, stored || 0);
  while (rounds?.[rows]?.m) rows += ROW_STEP;
  const lastUsed = Math.max(0, ...Object.keys(rounds || {}).map(Number).filter((n) => rounds[n]?.m));
  while (rows <= lastUsed) rows += ROW_STEP;
  return rows;
}

/* ---------- 팀 합계 ---------- */

export function emptyStats() {
  return { rounds: 0, kills: 0, damage: 0, damagePts: 0, bots: 0, chickenBR: 0, chickenSN: 0, botHist: {}, p: {} };
}

// 점수 규칙과 무관한 합계만 만든다. 규칙이 바뀌어도 시트를 다시 읽지 않고 점수를 다시 낼 수 있다.
export function computeStats(rounds, players, rotation) {
  const stats = emptyStats();
  for (const [key, round] of Object.entries(rounds || {})) {
    if (!round?.m) continue;
    stats.rounds += 1;
    players.forEach((player, i) => {
      if (!player) return;
      const cell = round.p?.[i] || {};
      const own = (stats.p[i] ||= { k: 0, d: 0, dp: 0, x: 0, mk: 0, md: 0 });
      const kills = num(cell.k);
      const damage = num(cell.d);
      own.k += kills;
      own.d += damage;
      own.dp = num(own.dp) + Math.floor(damage / 100); // 방송 화면에서 선수별 딜 점수를 정확히 보여 주려고 라운드마다 내림한 값을 쌓는다
      own.x += cell.x ? 1 : 0;
      own.mk = Math.max(own.mk, kills);
      own.md = Math.max(own.md, damage);
      stats.kills += kills;
      stats.damage += damage;
      stats.damagePts += Math.floor(damage / 100);
    });
    const bots = num(round.b);
    stats.bots += bots;
    if (bots > 0) stats.botHist[bots] = (stats.botHist[bots] || 0) + 1;
    if (round.c) {
      if (groupOfRound(rotation, Number(key)) === "SN") stats.chickenSN += 1;
      else stats.chickenBR += 1;
    }
  }
  return stats;
}

export function teamBase(players, rules) {
  const goalSum = players.reduce((sum, player) => sum + (player ? num(player.goal) : 0), 0);
  // 점수만 비교하는 회차: 티어 합(팀 균형용)만 남기고 기준·목표는 두지 않는다.
  if (rules.scoreOnly) return { goalSum, base: 0, extra: 0, target: 0 };
  const base = Math.max(goalSum, num(rules.minBase));
  const extra = Math.max(0, num(rules.minBase) - goalSum);
  const target = Math.ceil((base * num(rules.goalPct)) / 10000);
  return { goalSum, base, extra, target };
}

export function teamScore(team, rules) {
  const stats = team.stats || emptyStats();
  const { goalSum, base, extra, target } = teamBase(team.players, rules);

  let death = 0;
  team.players.forEach((player, i) => {
    if (player) death += num(stats.p?.[i]?.x) * num(player.death);
  });

  let botPenalty = 0;
  if (rules.botOn) {
    for (const [bots, count] of Object.entries(stats.botHist || {})) {
      botPenalty += Math.max(0, Number(bots) - num(rules.botFree)) * num(rules.botCost) * count;
    }
  }

  const chickenPoints = num(stats.chickenBR) * num(rules.chickenBR) + num(stats.chickenSN) * num(rules.chickenSN);
  const active = (team.adj || []).filter((item) => item.active !== false);
  const bonus = active.filter((item) => item.kind === "bonus").reduce((sum, item) => sum + num(item.amount), 0);
  const penalty = active.filter((item) => item.kind === "penalty").reduce((sum, item) => sum + num(item.amount), 0);
  const roundPoints = num(stats.kills) + num(stats.damagePts) - death + chickenPoints - botPenalty;
  const score = extra + roundPoints + bonus - penalty;

  return {
    goalSum, base, extra, target, score, bonus, penalty, death, botPenalty, chickenPoints,
    // 기준 점수가 0이면 목표가 없는 팀이다. 목표·달성률 없이 점수만 쌓으며 끝없이 진행한다.
    open: !(base > 0),
    pct: base > 0 ? (score / base) * 100 : 0,
    remain: Math.max(0, target - score),
    reached: base > 0 && score >= target,
    rounds: num(stats.rounds),
    chickens: num(stats.chickenBR) + num(stats.chickenSN),
    kills: num(stats.kills),
    pureKills: num(stats.kills) - num(stats.bots),
    damage: num(stats.damage)
  };
}

export function formatPct(value) {
  return `${(Math.round(value * 100) / 100).toFixed(2)}%`;
}

// 달성률(반올림 전 실제 값) → 치킨 → 봇 제외 킬. 목표가 없는 팀은 달성률이 없어서 점수로 견주고, 목표가 있는 팀 뒤에 둔다.
export function compareScores(a, b) {
  const aOpen = !(a.base > 0);
  const bOpen = !(b.base > 0);
  if (aOpen !== bOpen) return aOpen ? 1 : -1;
  const main = aOpen ? b.score - a.score : b.score * a.base - a.score * b.base;
  return main || (b.chickens - a.chickens) || (b.pureKills - a.pureKills);
}

export function rankTeams(teams, rules) {
  const rows = teams.map((team) => ({ team, score: teamScore(team, rules), rank: null }));
  const order = (a, b) => (a.team.order ?? 0) - (b.team.order ?? 0);
  const playing = rows.filter((row) => row.team.state !== "surrendered")
    .sort((a, b) => compareScores(a.score, b.score) || order(a, b));
  playing.forEach((row, i) => {
    row.rank = i > 0 && compareScores(playing[i - 1].score, row.score) === 0 ? playing[i - 1].rank : i + 1;
  });
  return [...playing, ...rows.filter((row) => row.team.state === "surrendered").sort(order)];
}

export function autoTeamName(players) {
  const first = players.find(Boolean);
  return first ? `${first.name}팀` : "새 팀";
}

/* ---------- 배틀로얄 맵 중복 ---------- */

export function mapCycle(rounds, rotation, maps) {
  const pool = (maps || []).filter((m) => m.group === "BR" && m.active !== false).map((m) => m.id);
  const used = new Set();
  const warn = new Set();
  let cycle = 1;
  const keys = Object.keys(rounds || {}).map(Number).sort((a, b) => a - b);
  for (const n of keys) {
    const round = rounds[n];
    if (!round?.m || groupOfRound(rotation, n) !== "BR") continue;
    if (used.has(round.m) && round.dupOk === false) warn.add(n);
    used.add(round.m);
    if (pool.length && pool.every((id) => used.has(id))) {
      used.clear();
      cycle += 1;
    }
  }
  return { warn, used, cycle, pool };
}

/* ---------- 종료 결과와 개인 전적 ---------- */

export function buildResult(teams, rules) {
  const rows = rankTeams(teams, rules).map(({ team, score, rank }) => ({
    tid: team.id,
    name: team.name,
    rank,
    surrendered: team.state === "surrendered",
    score: score.score,
    base: score.base,
    target: score.target,
    reached: score.reached,
    chickens: score.chickens,
    kills: score.kills,
    pureKills: score.pureKills,
    damage: score.damage,
    rounds: score.rounds,
    players: team.players.map((player, i) => {
      if (!player) return null;
      const own = team.stats?.p?.[i] || {};
      return {
        pid: player.pid, name: player.name, tierName: player.tierName || "미배정",
        kills: num(own.k), damage: num(own.d), deaths: num(own.x), maxKills: num(own.mk), maxDamage: num(own.md)
      };
    }).filter(Boolean)
  }));
  return { teams: rows, winners: rows.filter((row) => row.rank === 1).map((row) => row.tid) };
}

export function careerStats(matches) {
  const people = new Map();
  for (const match of matches) {
    if (match.status !== "ended" || !match.result) continue;
    for (const team of match.result.teams) {
      for (const player of team.players) {
        let row = people.get(player.pid);
        if (!row) {
          row = {
            pid: player.pid, name: player.name, played: 0, wins: 0, surrenders: 0, reached: 0, rankSum: 0, rankCount: 0,
            rounds: 0, kills: 0, damage: 0, deaths: 0, chickens: 0, maxKills: 0, maxDamage: 0, lastAt: 0
          };
          people.set(player.pid, row);
        }
        row.played += 1;
        row.wins += team.rank === 1 ? 1 : 0;
        row.surrenders += team.surrendered ? 1 : 0;
        row.reached += team.reached ? 1 : 0;
        if (team.rank) { row.rankSum += team.rank; row.rankCount += 1; }
        row.rounds += team.rounds;
        row.chickens += team.chickens;
        row.kills += player.kills;
        row.damage += player.damage;
        row.deaths += player.deaths;
        row.maxKills = Math.max(row.maxKills, player.maxKills);
        row.maxDamage = Math.max(row.maxDamage, player.maxDamage);
        if ((match.endedAt || 0) >= row.lastAt) { row.lastAt = match.endedAt || 0; row.name = player.name; }
      }
    }
  }
  return [...people.values()];
}

export function kdText(kills, deaths, rounds) {
  if (!rounds) return "—";
  if (!deaths) return kills > 0 ? "PERFECT" : "0.00";
  return (kills / deaths).toFixed(2);
}

export function ratio(top, bottom, scale = 1) {
  return bottom ? ((top / bottom) * scale).toFixed(2) : "—";
}

export function csvText(rows) {
  const cell = (value) => {
    let text = String(value ?? "");
    if (typeof value !== "number" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return "﻿" + rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
