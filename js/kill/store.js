// Firestore 읽기·쓰기. 경로는 모두 channels/{channelId} 아래에 둔다.

import { db } from "../firebase-config.js";
import {
  addDoc, collection, deleteDoc, deleteField, doc, getDoc, getDocs, onSnapshot, runTransaction, setDoc, updateDoc
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

import {
  DEFAULT_MAPS, DEFAULT_RULES, TEAM_SIZE, botExceedsKills, buildResult, computeStats, emptyStats, newId, num, teamScore, visibleRows
} from "./calc.js";

let cid = "";
let me = { uid: "", name: "" };

export function configure(channelId, user) {
  cid = channelId;
  me = user;
}

const kill = (name) => doc(db, "channels", cid, "kill", name);
const matchesCol = () => collection(db, "channels", cid, "killMatches");
const matchRef = (mid) => doc(db, "channels", cid, "killMatches", mid);
const teamsCol = (mid) => collection(db, "channels", cid, "killMatches", mid, "teams");
const teamRef = (mid, tid) => doc(db, "channels", cid, "killMatches", mid, "teams", tid);
const accessRef = (mid, tid) => doc(db, "channels", cid, "killMatches", mid, "access", tid);
const sheetRef = (mid, tid, gen) => doc(db, "channels", cid, "killMatches", mid, "teams", tid, "sheets", `g${gen}`);
const auctionsCol = (mid) => collection(db, "channels", cid, "killMatches", mid, "auctions");
const logsCol = () => collection(db, "channels", cid, "killLogs");

const clone = (value) => JSON.parse(JSON.stringify(value));
const stamp = () => ({ by: me.uid, byName: me.name, at: Date.now() });

export function withDefaults(settings) {
  return {
    tiers: settings?.tiers || [],
    maps: settings?.maps || clone(DEFAULT_MAPS),
    rules: { ...DEFAULT_RULES, ...(settings?.rules || {}) }
  };
}

/* ---------- 실시간 구독 ---------- */

function watchDoc(ref, next, fallback) {
  return onSnapshot(ref, (snap) => next(snap.exists() ? snap.data() : fallback), (error) => {
    console.warn("킬내기 구독 실패", ref.path, error);
    next(fallback, error);
  });
}

function watchCol(ref, next) {
  return onSnapshot(ref, (snap) => next(snap.docs.map((item) => ({ id: item.id, ...item.data() }))), (error) => {
    console.warn("킬내기 목록 구독 실패", ref.path, error);
    next([], error);
  });
}

export const watchSettings = (next) => watchDoc(kill("settings"), next, null);
export const watchRoster = (next) => watchDoc(kill("roster"), (data, error) => next(data?.p || {}, error), {});
export const watchState = (next) => watchDoc(kill("state"), next, { activeMatchId: null });
export const watchPublic = (next) => watchDoc(kill("public"), next, { enabled: false });
export const watchMatches = (next) => watchCol(matchesCol(), next);
export const watchTeams = (mid, next) => watchCol(teamsCol(mid), (list, error) => next(list.sort((a, b) => a.order - b.order), error));
export const watchSheet = (mid, tid, gen, next) => watchDoc(sheetRef(mid, tid, gen), (data, error) => next(data?.r || {}, error), null);

export async function listAuctions(mid) {
  const snap = await getDocs(auctionsCol(mid));
  return snap.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => b.at - a.at);
}

export async function listLogs() {
  const snap = await getDocs(logsCol());
  return snap.docs.map((item) => item.data()).sort((a, b) => b.at - a.at);
}

export async function listMembers() {
  const snap = await getDocs(collection(db, "channels", cid, "members"));
  return snap.docs.map((item) => ({ uid: item.id, ...item.data() }))
    .filter((member) => ["approved", "active"].includes(member.status));
}

// 승인된 채널 사용자 목록(관리자 전용). 읽지 못하면 null.
export const watchMembers = (next) => watchCol(collection(db, "channels", cid, "members"), (list, error) => next(error ? null
  : list.map((item) => ({ ...item, uid: item.id })).filter((member) => ["approved", "active"].includes(member.status))));

export async function readSheet(mid, tid, gen) {
  const snap = await getDoc(sheetRef(mid, tid, gen));
  return snap.exists() ? snap.data().r || {} : {};
}

export function log(action, detail = "") {
  return addDoc(logsCol(), { actorUid: me.uid, actorName: me.name, action, detail: String(detail).slice(0, 500), at: Date.now() })
    .catch((error) => console.warn("활동 기록 실패", error));
}

/* ---------- 설정과 명단 ---------- */

export async function saveSettings(patch) {
  await setDoc(kill("settings"), { ...patch, updatedAt: Date.now(), updatedBy: me.uid }, { merge: true });
}

export async function setPublicBoard(patch) {
  await setDoc(kill("public"), patch, { merge: true });
}

// changes: { participantId: {필드...} 또는 null(삭제) }
export async function saveRoster(changes) {
  const merged = {};
  const removed = {};
  for (const [pid, value] of Object.entries(changes)) {
    if (value === null) removed[`p.${pid}`] = deleteField();
    else merged[pid] = value;
  }
  if (Object.keys(merged).length) await setDoc(kill("roster"), { p: merged }, { merge: true });
  if (Object.keys(removed).length) await updateDoc(kill("roster"), removed);
}

export async function syncAccess(mid, teams, roster) {
  for (const team of teams) {
    await setDoc(accessRef(mid, team.id), { uids: accessUids(team.players, roster) });
  }
}

function accessUids(players, roster) {
  return [...new Set(players.map((player) => player && roster[player.pid]?.uid).filter(Boolean))];
}

/* ---------- 회차 ---------- */

export async function createMatch(title, settings) {
  const mid = newId("m");
  const { rules, maps } = withDefaults(settings);
  await setDoc(matchRef(mid), {
    title, status: "draft", rules: clone(rules), maps: clone(maps.filter((map) => map.active !== false)),
    candidates: [], manual: {}, groups: [], teams: [], seed: 1 + Math.floor(Math.random() * 1e9), rev: 1,
    createdAt: Date.now(), createdBy: me.uid
  });
  return mid;
}

export async function saveDraft(mid, patch, expectedRev) {
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(matchRef(mid));
    const match = snap.data();
    if (!match || match.status !== "draft") throw new Error("준비 중인 회차가 아닙니다.");
    if (match.rev !== expectedRev) throw new Error("다른 관리자가 먼저 수정했습니다. 최신 내용을 불러옵니다.");
    tx.update(matchRef(mid), { ...clone(patch), rev: expectedRev + 1 });
    return expectedRev + 1;
  });
}

export async function renameMatch(mid, title) {
  await updateDoc(matchRef(mid), { title });
  log("회차 이름 변경", title);
}

function newTeamDoc(team, order) {
  return {
    name: team.name, order, players: team.players, state: "playing", gen: 1, genSeq: 1, resets: 0,
    stack: [], adj: [], stats: emptyStats(), rows: 50, updatedAt: Date.now()
  };
}

export async function startMatch(mid, teams, roster, expectedRev) {
  await runTransaction(db, async (tx) => {
    const state = (await tx.get(kill("state"))).data();
    const match = (await tx.get(matchRef(mid))).data();
    if (state?.activeMatchId) throw new Error("이미 진행 중인 회차가 있습니다. 먼저 종료해 주세요.");
    if (!match || match.status !== "draft") throw new Error("이미 시작했거나 삭제된 회차입니다.");
    if (match.rev !== expectedRev) throw new Error("다른 관리자가 편성을 바꿨습니다. 다시 확인해 주세요.");

    teams.forEach((team, order) => {
      tx.set(teamRef(mid, team.id), newTeamDoc(clone(team), order));
      tx.set(accessRef(mid, team.id), { uids: accessUids(team.players, roster) });
    });
    tx.update(matchRef(mid), { status: "active", startedAt: Date.now(), everStarted: true });
    tx.set(kill("state"), { activeMatchId: mid });
    tx.set(kill("public"), { activeMatchId: mid }, { merge: true });
  });
  log("회차 시작", mid);
}

export async function addLateTeam(mid, team, order, roster) {
  await runTransaction(db, async (tx) => {
    const match = (await tx.get(matchRef(mid))).data();
    if (match?.status !== "active") throw new Error("진행 중인 회차에만 팀을 추가할 수 있습니다.");
    tx.set(teamRef(mid, team.id), newTeamDoc(clone(team), order));
    tx.set(accessRef(mid, team.id), { uids: accessUids(team.players, roster) });
  });
  log("중간 참여 팀 추가", team.name);
}

// 종료 직전에 모든 시트를 다시 읽어 합계를 새로 만든다.
export async function recountTeams(mid, match, teams) {
  const counted = [];
  for (const team of teams) {
    const rounds = await readSheet(mid, team.id, team.gen);
    counted.push({ ...team, stats: computeStats(rounds, team.players, match.rules.rotation), sheet: rounds });
  }
  return counted;
}

export async function endMatch(mid, counted, rules, reason) {
  const result = buildResult(counted, rules);
  await runTransaction(db, async (tx) => {
    const match = (await tx.get(matchRef(mid))).data();
    if (match?.status !== "active") throw new Error("이미 종료된 회차입니다.");
    for (const team of counted) {
      const current = (await tx.get(teamRef(mid, team.id))).data();
      if (current.gen !== team.gen) throw new Error("종료 처리 중에 불판이 실행되었습니다. 다시 시도해 주세요.");
    }
    for (const team of counted) tx.update(teamRef(mid, team.id), { stats: clone(team.stats), updatedAt: Date.now() });
    tx.update(matchRef(mid), { status: "ended", endedAt: Date.now(), result, endReason: reason || "" });
    tx.set(kill("state"), { activeMatchId: null });
    tx.set(kill("public"), { activeMatchId: null, lastMatchId: mid }, { merge: true });
  });
  log("회차 종료", reason || mid);
}

export async function reopenMatch(mid, reason) {
  await runTransaction(db, async (tx) => {
    const state = (await tx.get(kill("state"))).data();
    if (state?.activeMatchId) throw new Error("진행 중인 다른 회차가 있어 재개할 수 없습니다.");
    const match = (await tx.get(matchRef(mid))).data();
    if (match?.status !== "ended") throw new Error("종료된 회차만 재개할 수 있습니다.");
    tx.update(matchRef(mid), { status: "active", result: null, endedAt: null });
    tx.set(kill("state"), { activeMatchId: mid });
    tx.set(kill("public"), { activeMatchId: mid, lastMatchId: null }, { merge: true });
  });
  log("회차 재개", reason);
}

export async function deleteMatch(mid, reason) {
  const snap = await getDoc(matchRef(mid));
  const match = snap.data();
  if (!match) return;
  if (match.status === "draft" && !match.everStarted) {
    await deleteDoc(matchRef(mid));
    return;
  }
  await runTransaction(db, async (tx) => {
    const state = (await tx.get(kill("state"))).data();
    const current = (await tx.get(matchRef(mid))).data();
    const board = (await tx.get(kill("public"))).data() || {};
    tx.update(matchRef(mid), { status: "deleted", prevStatus: current.status, deletedAt: Date.now() });
    if (state?.activeMatchId === mid) tx.set(kill("state"), { activeMatchId: null });
    tx.set(kill("public"), {
      activeMatchId: board.activeMatchId === mid ? null : board.activeMatchId || null,
      lastMatchId: board.lastMatchId === mid ? null : board.lastMatchId || null
    }, { merge: true });
  });
  log("회차 삭제", reason);
}

export async function restoreMatch(mid) {
  await runTransaction(db, async (tx) => {
    const state = (await tx.get(kill("state"))).data();
    const match = (await tx.get(matchRef(mid))).data();
    if (match?.status !== "deleted") throw new Error("삭제된 회차가 아닙니다.");
    const back = match.prevStatus || "ended";
    if (back === "active" && state?.activeMatchId) throw new Error("진행 중인 다른 회차가 있어 복구할 수 없습니다.");
    tx.update(matchRef(mid), { status: back });
    if (back === "active") {
      tx.set(kill("state"), { activeMatchId: mid });
      tx.set(kill("public"), { activeMatchId: mid }, { merge: true });
    }
  });
  log("회차 복구", mid);
}

export async function changeRules(mid, rules, reason) {
  const snap = await getDoc(matchRef(mid));
  const match = snap.data();
  const history = [...(match.ruleHistory || []), { ...stamp(), reason, before: match.rules }].slice(-50);
  await updateDoc(matchRef(mid), { rules: clone(rules), ruleHistory: history });
  log("진행 중 규칙 변경", reason);
}

export async function changeMatchMaps(mid, maps) {
  await updateDoc(matchRef(mid), { maps: clone(maps) });
  log("회차 맵 목록 변경", mid);
}

/* ---------- 팀 ---------- */

async function editTeam(mid, tid, change) {
  return runTransaction(db, async (tx) => {
    const snap = await tx.get(teamRef(mid, tid));
    if (!snap.exists()) throw new Error("팀을 찾을 수 없습니다.");
    const patch = change(snap.data());
    tx.update(teamRef(mid, tid), { ...clone(patch), updatedAt: Date.now() });
  });
}

export async function renameTeam(mid, tid, name) {
  await updateDoc(teamRef(mid, tid), { name });
  log("팀 이름 변경", name);
}

export async function resetTeam(mid, tid, teamName) {
  await editTeam(mid, tid, (team) => {
    if (team.state !== "playing") throw new Error("서렌한 팀은 서렌을 취소한 뒤 불판할 수 있습니다.");
    const next = team.genSeq + 1;
    return {
      gen: next, genSeq: next, resets: team.resets + 1, stats: emptyStats(), adj: [], rows: 50,
      stack: [...team.stack, { gen: team.gen, stats: team.stats, adj: team.adj, rows: team.rows, ...stamp() }]
    };
  });
  log("불판", teamName);
}

export async function restoreReset(mid, tid, teamName, reason) {
  await editTeam(mid, tid, (team) => {
    if (team.state !== "playing") throw new Error("서렌을 먼저 취소해 주세요.");
    if (!team.stack.length) throw new Error("복구할 불판 기록이 없습니다.");
    const stack = [...team.stack];
    const last = stack.pop();
    return {
      gen: last.gen, stats: last.stats, adj: last.adj, rows: last.rows, stack, resets: team.resets - 1,
      replaced: [...(team.replaced || []), { gen: team.gen, stats: team.stats, adj: team.adj, ...stamp() }]
    };
  });
  log("불판 복구", `${teamName} · ${reason}`);
}

export async function setSurrender(mid, tid, surrendered, teamName) {
  await editTeam(mid, tid, () => ({ state: surrendered ? "surrendered" : "playing" }));
  log(surrendered ? "서렌" : "서렌 취소", teamName);
}

export async function addAdjustment(mid, tid, { kind, amount, reason }, teamName) {
  await editTeam(mid, tid, (team) => ({
    adj: [...team.adj, { id: newId("a"), kind, amount, reason, active: true, ...stamp() }]
  }));
  log(kind === "bonus" ? "가점" : "패널티", `${teamName} ${amount}점 · ${reason}`);
}

export async function cancelAdjustment(mid, tid, adjId, teamName) {
  await editTeam(mid, tid, (team) => ({
    adj: team.adj.map((item) => (item.id === adjId ? { ...item, active: false, cancelledAt: Date.now(), cancelledBy: me.uid } : item))
  }));
  log("가감점 취소", teamName);
}

/* ---------- 시트 저장 ---------- */

// 셀 키: "라운드:m|c|b" 또는 "라운드:슬롯:k|d|x"
export function readCell(rounds, key) {
  const [n, a, b] = key.split(":");
  const round = rounds[n];
  if (b !== undefined) return round?.p?.[a]?.[b] ?? (b === "x" ? false : null);
  if (a === "m") return round?.m ?? "";
  if (a === "c") return round?.c ?? false;
  return round?.b ?? null;
}

export function writeCell(rounds, key, value, dupAllowed) {
  const [n, a, b] = key.split(":");
  const round = (rounds[n] ||= {});
  if (b !== undefined) {
    round.p ||= {};
    round.p[a] ||= {};
    round.p[a][b] = value;
  } else {
    round[a] = value;
    if (a === "m" && value) round.dupOk = Boolean(dupAllowed);
  }
}

export const applyOps = (rounds, ops, dupAllowed) => {
  const next = clone(rounds);
  for (const op of ops) for (const cell of op.cells) writeCell(next, cell.k, cell.after, dupAllowed);
  return next;
};

export async function saveSheet({ mid, tid, gen, ops, rules }) {
  return runTransaction(db, async (tx) => {
    const team = (await tx.get(teamRef(mid, tid))).data();
    const sheet = await tx.get(sheetRef(mid, tid, gen));
    if (!team) return { blocked: "팀을 찾을 수 없습니다." };
    if (team.gen !== gen) return { blocked: "불판 처리되어 이전 기록은 반영하지 않았습니다." };
    if (team.state !== "playing") return { blocked: "서렌한 팀이라 저장하지 않았습니다." };

    const rounds = sheet.exists() ? clone(sheet.data().r || {}) : {};
    const merged = new Map();
    for (const op of ops) {
      for (const cell of op.cells) {
        if (!merged.has(cell.k)) merged.set(cell.k, { before: cell.before, after: cell.after });
        else merged.get(cell.k).after = cell.after;
      }
    }
    const conflicts = [];
    for (const [key, { before, after }] of merged) {
      const server = readCell(rounds, key);
      if (server !== before && server !== after) conflicts.push({ k: key, server, mine: after });
    }
    if (conflicts.length) return { conflicts };

    // 봇킬이 전체 킬보다 많은 라운드를 건드린 작업은 통째로 보류한다.
    const trial = applyOps(rounds, ops, rules.dupAllowed);
    const invalid = new Set();
    for (const key of merged.keys()) {
      const n = key.split(":")[0];
      if (botExceedsKills(trial[n], team.players)) invalid.add(n);
    }
    const heldKeys = new Set();
    const good = [];
    for (const op of ops) {
      const held = op.cells.some((cell) => invalid.has(cell.k.split(":")[0]) || heldKeys.has(cell.k));
      if (held) op.cells.forEach((cell) => heldKeys.add(cell.k));
      else good.push(op);
    }
    if (good.length) {
      const next = applyOps(rounds, good, rules.dupAllowed);
      tx.set(sheetRef(mid, tid, gen), { r: next, updatedAt: Date.now(), updatedBy: me.uid });
      tx.update(teamRef(mid, tid), {
        stats: computeStats(next, team.players, rules.rotation),
        rows: visibleRows(next, team.rows),
        updatedAt: Date.now()
      });
    }
    return { done: good.map((op) => op.id), invalid: [...invalid], rounds: good.length ? applyOps(rounds, good, rules.dupAllowed) : rounds };
  });
}

/* ---------- 경매 교체 ---------- */

export async function confirmSwap(mid, teams, record, expectedRev) {
  const id = newId("x");
  await runTransaction(db, async (tx) => {
    const match = (await tx.get(matchRef(mid))).data();
    if (!match || match.status !== "draft" || match.everStarted) throw new Error("경기 시작 전에만 경매 교체를 할 수 있습니다.");
    if (match.rev !== expectedRev) throw new Error("편성이 바뀌었습니다. 다시 확인해 주세요.");
    tx.update(matchRef(mid), { teams: clone(teams), rev: expectedRev + 1 });
    tx.set(doc(db, "channels", cid, "killMatches", mid, "auctions", id), { ...clone(record), status: "done", ...stamp() });
  });
  log("경매 교체", `${record.a.name} ↔ ${record.b.name}`);
  return expectedRev + 1;
}

export async function cancelSwap(mid, auctionId, teams, reason, expectedRev) {
  await runTransaction(db, async (tx) => {
    const match = (await tx.get(matchRef(mid))).data();
    if (!match || match.status !== "draft" || match.everStarted) throw new Error("경기 시작 전에만 취소할 수 있습니다.");
    if (match.rev !== expectedRev) throw new Error("편성이 바뀌었습니다. 다시 확인해 주세요.");
    tx.update(matchRef(mid), { teams: clone(teams), rev: expectedRev + 1 });
    tx.update(doc(db, "channels", cid, "killMatches", mid, "auctions", auctionId), {
      status: "cancelled", cancelReason: reason, cancelledAt: Date.now(), cancelledBy: me.uid
    });
  });
  log("경매 취소", reason);
}

export { TEAM_SIZE, num, teamScore };
