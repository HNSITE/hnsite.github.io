// 자리별 티어 분류와 팀 자동 편성. 순수 함수만 둔다.
// info[pid] = { name, tierId, tierOrder, goal, death }

import { TEAM_SIZE, num } from "./calc.js";

export function seededRandom(seed) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// 상위 티어부터. 같은 티어 안은 무작위. 미배정은 목표 점수가 가장 가까운 티어 뒤에 둔다.
export function orderBySkill(pids, info, tiers, random) {
  const nearest = (goal) => {
    let best = 0;
    tiers.forEach((tier, i) => {
      if (Math.abs(num(tier.goal) - goal) < Math.abs(num(tiers[best].goal) - goal)) best = i;
    });
    return best;
  };
  const key = new Map();
  for (const pid of shuffled(pids, random)) {
    const person = info[pid] || {};
    const position = tiers.findIndex((tier) => tier.id === person.tierId);
    if (position >= 0) key.set(pid, [position, 0, 0]);
    else key.set(pid, [tiers.length ? nearest(num(person.goal)) : 0, 1, -num(person.goal)]);
  }
  return [...key.keys()].sort((a, b) => {
    const x = key.get(a);
    const y = key.get(b);
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  });
}

// F명을 size개의 자리 후보군으로 나눈다. 나머지는 앞 자리부터 한 명씩.
export function splitSlots(ordered, size) {
  const base = Math.floor(ordered.length / size);
  const rest = ordered.length % size;
  const classes = [];
  let start = 0;
  for (let i = 0; i < size; i += 1) {
    const count = base + (i < rest ? 1 : 0);
    classes.push(ordered.slice(start, start + count));
    start += count;
  }
  return classes;
}

export function spreadOf(teams, info) {
  const sums = teams
    .filter((team) => team.slots.some(Boolean))
    .map((team) => team.slots.reduce((sum, pid) => sum + (pid ? num(info[pid]?.goal) : 0), 0));
  if (sums.length < 2) return 0;
  return Math.max(...sums) - Math.min(...sums);
}

// 이미 앉은 사람은 그대로 두고 빈자리만 균형을 맞춰 채운다. 팀 수는 줄이지 않는다.
export function fillRemaining({ mode, candidates, order, groups = [], teams = [], info, random = Math.random }) {
  const size = TEAM_SIZE[mode];
  const seated = teams.map((team) => ({ slots: team.slots, pins: team.slots.map(Boolean) }));
  const result = autoAssign({ mode, candidates, order, groups, teams: seated, info, balance: true, relax: true, random });
  const count = Math.max(result.teams.length, teams.length);
  return {
    errors: result.errors,
    teams: Array.from({ length: count }, (_, t) => {
      const slots = result.teams[t]?.slots || Array(size).fill(null);
      // 고정 표시는 사용자가 정해 둔 것만 남긴다.
      return { slots, pins: slots.map((pid, s) => Boolean(pid && teams[t]?.pins?.[s] && teams[t].slots[s] === pid)) };
    })
  };
}

// 자리별 뽑기: slot번 자리(0부터)만 채운다.
// 아직 팀에 없는 사람을 티어 순으로 세워 두고, 앞 자리(비어 있는) 몫만큼 건너뛴 다음 빈 자리 수만큼 뽑아 무작위 팀에 앉힌다.
// 그래서 1번 자리는 가장 높은 티어, 2번 자리는 그다음 티어가 들어가고, 순서를 바꿔 눌러도 자리 몫이 어긋나지 않는다.
// 빈 자리가 하나도 없으면 그 자리 사람들끼리 팀을 다시 섞는다. 고정한 자리는 그대로 둔다.
// order = 티어 순으로 세운 참가자(orderBySkill). 반환 kind: "draw" 새로 앉힘 · "shuffle" 다시 섞음 · "none" 할 일 없음
export function drawSlot({ slot, candidates, order, teams, random = Math.random }) {
  const next = teams.map((team) => ({ slots: [...team.slots], pins: [...team.pins] }));
  const empty = next.map((team, t) => (team.slots[slot] ? -1 : t)).filter((t) => t >= 0);
  const chosen = new Set(candidates);
  const seated = new Set(next.flatMap((team) => team.slots.filter(Boolean)));
  const waiting = order.filter((pid) => chosen.has(pid) && !seated.has(pid));
  const reserve = next.reduce((sum, team) => sum + team.slots.slice(0, slot).filter((pid) => !pid).length, 0);
  const picked = waiting.slice(reserve, reserve + empty.length);
  if (picked.length) {
    const spots = shuffled(empty, random).slice(0, picked.length);
    shuffled(picked, random).forEach((pid, i) => {
      next[spots[i]].slots[slot] = pid;
      next[spots[i]].pins[slot] = false;
    });
    return { teams: next, kind: "draw", count: picked.length };
  }
  if (empty.length) return { teams: next, kind: "none", count: 0 };
  const movable = next.map((team, t) => (team.pins[slot] ? -1 : t)).filter((t) => t >= 0);
  if (movable.length < 2) return { teams: next, kind: "none", count: 0 };
  const people = shuffled(movable.map((t) => next[t].slots[slot]), random);
  movable.forEach((t, i) => { next[t].slots[slot] = people[i]; });
  return { teams: next, kind: "shuffle", count: movable.length };
}

/**
 * @returns {{teams: Array<{slots: (string|null)[], pins: boolean[]}>, errors: string[], classes: string[][]}}
 */
export function autoAssign({ mode, candidates, order, groups = [], teams = [], info, balance, random = Math.random, relax = false }) {
  const size = TEAM_SIZE[mode];
  const chosen = new Set(candidates);
  const errors = [];
  const liveGroups = groups
    .map((group) => group.members.filter((pid) => chosen.has(pid)))
    .filter((members) => members.length >= 2);
  for (const members of liveGroups) {
    if (members.length > size) errors.push(`묶음 인원(${members.length}명)이 정원 ${size}명을 넘습니다.`);
  }

  const grouped = new Set(liveGroups.flat());
  const general = order.filter((pid) => chosen.has(pid) && !grouped.has(pid));
  const classes = splitSlots(general, size);

  const pinned = [];
  teams.forEach((team, t) => {
    team.slots.forEach((pid, s) => {
      if (pid && team.pins?.[s] && chosen.has(pid) && s < size) pinned.push({ pid, t, s });
    });
  });

  const count = Math.max(
    Math.ceil(chosen.size / size),
    liveGroups.length,
    pinned.reduce((max, pin) => Math.max(max, pin.t + 1), 0)
  );
  const result = Array.from({ length: count }, (_, t) => ({
    slots: Array(size).fill(null),
    pins: Array.from({ length: size }, (_, s) => Boolean(teams[t]?.pins?.[s] && teams[t]?.slots[s] && chosen.has(teams[t].slots[s])))
  }));
  for (const pin of pinned) result[pin.t].slots[pin.s] = pin.pid;
  if (errors.length) return { teams: result, errors, classes };

  const placed = new Set(pinned.map((pin) => pin.pid));
  const waiting = classes.map((list) => list.filter((pid) => !placed.has(pid)));

  // 묶음: 고정된 사람이 있는 팀, 없으면 아직 묶음이 없는 팀
  const groupTeams = new Map();
  const taken = new Set();
  liveGroups.forEach((members, g) => {
    const homes = new Set(pinned.filter((pin) => members.includes(pin.pid)).map((pin) => pin.t));
    if (homes.size > 1) errors.push("같은 묶음의 인원이 서로 다른 팀에 고정되어 있습니다.");
    if (homes.size) { const [t] = homes; groupTeams.set(g, t); taken.add(t); }
  });
  liveGroups.forEach((members, g) => {
    if (groupTeams.has(g)) return;
    const t = result.findIndex((team, index) => !taken.has(index) && team.slots.filter((pid) => !pid).length >= members.filter((pid) => !placed.has(pid)).length);
    if (t < 0) { errors.push("묶음을 넣을 빈 팀이 없습니다. 고정을 풀어 주세요."); return; }
    groupTeams.set(g, t);
    taken.add(t);
  });

  const freeAt = (s) => result.reduce((sum, team) => sum + (team.slots[s] ? 0 : 1), 0);
  for (const [g, t] of groupTeams) {
    for (const pid of order.filter((id) => liveGroups[g].includes(id) && !placed.has(id))) {
      let best = -1;
      for (let s = 0; s < size; s += 1) {
        if (result[t].slots[s]) continue;
        if (best < 0 || freeAt(s) - waiting[s].length > freeAt(best) - waiting[best].length) best = s;
      }
      if (best < 0) { errors.push("묶음 인원이 들어갈 자리가 없습니다."); break; }
      result[t].slots[best] = pid;
      placed.add(pid);
    }
  }

  // relax: 고정 때문에 넘치는 자리의 가장 낮은 순번을 모자라는 가까운 자리로 옮긴다.
  let moved = 0;
  if (relax) {
    for (let s = 0; s < size; s += 1) {
      while (waiting[s].length > freeAt(s)) {
        const target = [...waiting.keys()]
          .filter((t) => waiting[t].length < freeAt(t))
          .sort((a, b) => Math.abs(a - s) - Math.abs(b - s))[0];
        if (target === undefined) break;
        if (target > s) waiting[target].unshift(waiting[s].pop());
        else waiting[target].push(waiting[s].shift());
        moved += 1;
      }
    }
  }

  const positions = waiting.map((list, s) => {
    const free = result.map((team, t) => (team.slots[s] ? -1 : t)).filter((t) => t >= 0);
    if (free.length < list.length) errors.push(`${s + 1}번 자리 후보가 빈자리보다 ${list.length - free.length}명 많습니다. 고정이나 묶음을 조정해 주세요.`);
    return free.slice(0, list.length);
  });
  if (errors.length) return { teams: result, errors, classes, moved };

  const fill = () => waiting.forEach((list, s) => {
    shuffled(list, random).forEach((pid, i) => { result[positions[s][i]].slots[s] = pid; });
  });
  fill();
  if (!balance) return { teams: result, errors, classes, moved };

  // 티어 균형: 먼저 같은 자리끼리만 맞바꿔 팀 목표 합계의 차이를 줄이고,
  // 그래도 차이가 남으면 다른 자리끼리도 맞바꿔 더 줄인다. 고정·묶음 인원은 움직이지 않는다.
  const cost = () => {
    const sums = result.map((team) => team.slots.reduce((sum, pid) => sum + (pid ? num(info[pid]?.goal) : 0), 0));
    const sizes = result.map((team) => team.slots.filter(Boolean).length);
    const full = sums.filter((_, i) => sizes[i] === size);
    const pool = full.length > 1 ? full : sums;
    if (!pool.length) return 0;
    const mean = pool.reduce((a, b) => a + b, 0) / (pool.length || 1);
    const spread = Math.max(...pool) - Math.min(...pool);
    return spread * 1e7 + pool.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  };
  const swappable = positions.map((list, s) => ({ s, list })).filter((item) => item.list.length > 1);
  const movable = positions.flatMap((list, s) => list.map((t) => ({ t, s })));
  const polish = (start) => {
    let current = start;
    for (let pass = 0; pass < 30; pass += 1) {
      let improved = false;
      for (let i = 0; i < movable.length; i += 1) {
        for (let j = i + 1; j < movable.length; j += 1) {
          const a = movable[i];
          const b = movable[j];
          if (a.t === b.t) continue;
          [result[a.t].slots[a.s], result[b.t].slots[b.s]] = [result[b.t].slots[b.s], result[a.t].slots[a.s]];
          const next = cost();
          if (next < current - 1e-9) { current = next; improved = true; }
          else [result[a.t].slots[a.s], result[b.t].slots[b.s]] = [result[b.t].slots[b.s], result[a.t].slots[a.s]];
        }
      }
      if (!improved) break;
    }
    return current;
  };
  let best = null;
  for (let restart = 0; restart < 8; restart += 1) {
    if (restart) fill();
    let current = cost();
    for (let step = 0; step < 600 && swappable.length; step += 1) {
      const { s, list } = swappable[Math.floor(random() * swappable.length)];
      const a = list[Math.floor(random() * list.length)];
      const b = list[Math.floor(random() * list.length)];
      if (a === b) continue;
      [result[a].slots[s], result[b].slots[s]] = [result[b].slots[s], result[a].slots[s]];
      const next = cost();
      if (next <= current) current = next;
      else [result[a].slots[s], result[b].slots[s]] = [result[b].slots[s], result[a].slots[s]];
    }
    current = polish(current);
    if (!best || current < best.cost) best = { cost: current, slots: result.map((team) => [...team.slots]) };
  }
  if (best) best.slots.forEach((slots, t) => { result[t].slots = slots; });
  return { teams: result, errors, classes, moved };
}
