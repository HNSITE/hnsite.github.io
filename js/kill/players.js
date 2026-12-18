// 킬내기 참가자는 그 채널의 승인된 사용자여야 한다.
// 명단(티어·기록)은 사용자 계정(uid)에 연결해서 쓴다.

import * as store from "./store.js";
import { newId, normalizeName } from "./calc.js";
import { button, h, modal, run } from "./ui.js";

export const memberName = (member) => String(member.name || (member.email || "").split("@")[0] || "이름 없음").slice(0, 30);

// 승인된 사용자 목록. 관리자 본인은 members 문서가 없어도 명단에 연결해 두었으면 포함한다.
function accounts(app) {
  const list = [...(app.members || [])];
  if (!list.some((m) => m.uid === app.uid) && Object.values(app.roster).some((p) => p.uid === app.uid)) list.push({ uid: app.uid, name: app.userName });
  return list;
}

// 이 명단 항목이 경기에 나갈 수 있는지. 사용자 목록을 아직 못 읽었으면 판단을 미룬다.
export function canPlay(app, pid) {
  const uid = app.roster[pid]?.uid;
  if (!uid) return false;
  return !app.members || accounts(app).some((m) => m.uid === uid);
}

// 티어가 없는 사람에게 명단에서 정해 둔 개별 점수(목표 goal · 사망 감점 death). 없으면 null.
export const ownPoints = (person, key) => (Number.isFinite(person?.[key]) ? person[key] : null);

// 채널 사용자 한 명당 한 줄. 명단에 아직 없으면 pid가 null이다.
export function channelPlayers(app) {
  const byUid = new Map(Object.entries(app.roster).filter(([, p]) => p.uid).map(([pid, p]) => [p.uid, [pid, p]]));
  return accounts(app).map((member) => {
    const [pid, person] = byUid.get(member.uid) || [null, null];
    return {
      key: pid || `u:${member.uid}`, pid, uid: member.uid, email: member.email || "",
      name: person?.name || memberName(member), account: memberName(member), prev: person?.prev || [],
      tier: person?.tier || null, active: person ? person.active !== false : true,
      goal: ownPoints(person, "goal"), death: ownPoints(person, "death")
    };
  }).sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

// 계정 없이 이름만 등록한 명단 중, 아직 명단에 없는 채널 사용자와 이름이 같은 것.
export function linkable(app) {
  const free = channelPlayers(app).filter((p) => !p.pid);
  const taken = new Set();
  const pairs = [];
  for (const [pid, person] of Object.entries(app.roster)) {
    if (person.uid || person.active === false) continue;
    const names = [person.name, ...(person.prev || [])].map(normalizeName);
    const hits = free.filter((p) => !taken.has(p.uid) && names.includes(normalizeName(p.account)));
    if (hits.length !== 1) continue;
    taken.add(hits[0].uid);
    pairs.push({ pid, person, player: hits[0] });
  }
  return pairs;
}

// 명단에 같은 이름이 있어, 연결할지부터 확인해야 하는 사용자(uid). 그냥 올리면 같은 사람이 둘이 된다.
export const pendingUids = (app) => new Set(linkable(app).map((pair) => pair.player.uid));

// 같은 사람인지 관리자가 확인한 것만 연결한다. other를 주면 "다른 사람" 선택지를 함께 보여 준다.
export function linkModal(app, pairs, done, other) {
  const boxes = pairs.map(() => h("input", { type: "checkbox", checked: true }));
  const link = async () => {
    const changes = {};
    pairs.forEach((pair, i) => { if (boxes[i].checked) changes[pair.pid] = { uid: pair.player.uid }; });
    const ids = Object.keys(changes);
    if (!ids.length) return false;
    if (!await run(() => store.saveRoster(changes), `${ids.length}명을 연결했습니다.`)) return false;
    for (const pid of ids) app.roster[pid] = { ...app.roster[pid], ...changes[pid] };
    store.log("계정 연결 변경", ids.map((pid) => app.roster[pid].name).join(", "));
    const mid = app.state.activeMatchId;
    if (mid && app.teams(mid)) await run(() => store.syncAccess(mid, app.teams(mid), app.roster));
    done?.(ids);
    return true;
  };
  modal({
    title: "같은 사람이면 연결하세요", wide: true,
    sub: "이름이 같은 채널 사용자입니다. 연결하면 티어와 지난 기록을 이어받고, 그 계정이 자기 팀 시트를 입력할 수 있습니다.",
    body: h("div", { class: "k-link-list" }, pairs.map((pair, i) => h("label", { class: "k-check" }, boxes[i],
      h("span", {}, `명단 ‘${pair.person.name}’ → 채널 사용자 ‘${pair.player.account}’`, h("small", {}, pair.player.email || "이메일 없음"))))),
    actions: [
      ...(other ? [{ label: "다른 사람입니다", kind: "ghost", run: async () => { await other(); return true; } }] : []),
      { label: "연결", run: link }
    ]
  });
}

export const linkNotice = (app, done) => {
  const pairs = app.members ? linkable(app) : [];
  return pairs.length ? h("div", { class: "k-notice warn k-link-notice" },
    h("span", {}, `계정 없는 명단 ${pairs.length}명이 채널 사용자와 이름이 같습니다.`),
    button("확인하고 연결", () => linkModal(app, pairs, done), "small")) : null;
};

// 명단에 아직 없는 사용자는 미배정으로 올리고, 넘겨받은 순서대로 pid를 돌려준다. 실패하면 null.
export async function ensureEntries(app, players) {
  const changes = {};
  const used = new Set(Object.values(app.roster).map((p) => normalizeName(p.name)));
  const pids = players.map((player) => {
    if (player.pid) return player.pid;
    let name = player.name;
    for (let n = 2; used.has(normalizeName(name)); n += 1) name = `${player.name.slice(0, 25)} (${n})`;
    used.add(normalizeName(name));
    const pid = newId("p");
    changes[pid] = { name, tier: null, uid: player.uid, active: true, createdAt: Date.now() };
    return pid;
  });
  if (Object.keys(changes).length) {
    if (!await run(() => store.saveRoster(changes))) return null;
    Object.assign(app.roster, changes);
  }
  return pids;
}
