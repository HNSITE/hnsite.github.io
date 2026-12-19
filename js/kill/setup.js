// 회차 준비: 한 화면에서 참가자를 고르고, 팀을 짜고, 바로 시작한다.
// 참가자는 채널의 승인된 사용자만 고를 수 있다. 지난 회차 참가자를 먼저 채워 둔다.

import * as store from "./store.js";
import { GROUP_SHORT, MODE_LABEL, TEAM_SIZE, autoTeamName, newId, normalizeName, num, parseCount, teamBase } from "./calc.js";
import { autoAssign, drawSlot, fillRemaining, orderBySkill, seededRandom, spreadOf } from "./assign.js";
import { ruleList, rulesForm } from "./forms.js";
import { canPlay, channelPlayers, ensureEntries, linkModal, linkNotice, linkable, ownPoints } from "./players.js";
import { askText, button, dateText, field, h, liveView, modal, run, showConfirm, toast } from "./ui.js";
import { PAID_ONLY, fullText, isFull, overText } from "../plan.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

export function setupView(app, root, { matchId }) {
  let d = null;
  let chain = Promise.resolve();
  let saving = 0;
  let search = "";
  let picked = null; // 옮기려고 고른 참가자
  let target = null; // 사람을 넣으려고 고른 빈 자리
  let rulesOpen = false;
  let offOpen = false; // 명단 맨 아래 "불참" 줄을 펼쳤는지
  let prefilled = false;

  const size = () => TEAM_SIZE[d.rules.mode];
  const tiers = () => app.settings.tiers;

  function load() {
    const match = app.match(matchId);
    if (!match) return;
    if (d && (saving || match.rev <= d.rev)) return;
    d = clone({
      title: match.title, rules: match.rules, maps: match.maps, candidates: match.candidates || [],
      manual: match.manual || {}, groups: match.groups || [], teams: match.teams || [], seed: match.seed, rev: match.rev
    });
  }

  function save() {
    saving += 1;
    chain = chain.then(async () => {
      const { rev, ...patch } = d;
      d.rev = await store.saveDraft(matchId, patch, rev);
    }).catch((error) => {
      toast(error.message || "저장하지 못했습니다.", "error");
      d = null;
    }).finally(() => { saving -= 1; if (!d) { load(); screen.redraw(); } });
    return chain;
  }

  const change = () => { screen.redraw(); save(); };

  function info() {
    const result = {};
    const ids = new Set([...d.candidates, ...d.teams.flatMap((t) => t.slots.filter(Boolean))]);
    for (const pid of ids) {
      const person = app.roster[pid];
      const index = tiers().findIndex((t) => t.id === person?.tier);
      const tier = tiers()[index];
      result[pid] = {
        name: person?.name || "(삭제된 참가자)", tierId: tier?.id || null, tierName: tier?.name || "미배정",
        tierOrder: index < 0 ? 999 : index,
        goal: tier ? num(tier.goal) : d.manual[pid]?.goal ?? ownPoints(person, "goal"),
        death: tier ? num(tier.death) : d.manual[pid]?.death ?? ownPoints(person, "death"),
        missing: !person,
        blocked: !canPlay(app, pid)
      };
    }
    return result;
  }

  const snapshotPlayers = (team, people) => team.slots.map((pid) => (pid ? {
    pid, name: people[pid].name, tier: people[pid].tierId, tierName: people[pid].tierName, goal: num(people[pid].goal), death: num(people[pid].death)
  } : null));

  const where = (pid) => {
    for (let t = 0; t < d.teams.length; t += 1) {
      const s = d.teams[t].slots.indexOf(pid);
      if (s >= 0) return { t, s };
    }
    return null;
  };

  const emptyTeam = () => ({ id: newId("t"), name: "새 팀", custom: false, slots: Array(size()).fill(null), pins: Array(size()).fill(false) });

  function renameAuto(people) {
    const used = new Set(d.teams.filter((t) => t.custom).map((t) => normalizeName(t.name)));
    d.teams.forEach((team, i) => {
      if (team.custom) return;
      const base = autoTeamName(team.slots.map((pid) => pid && { name: people[pid].name }));
      let name = base === "새 팀" ? `${i + 1}팀` : base;
      while (used.has(normalizeName(name))) name += " 2";
      team.name = name;
      used.add(normalizeName(name));
    });
  }

  /* ---------- 편성 바꾸기 ---------- */

  function fitSlots() {
    for (const team of d.teams) {
      team.slots = Array.from({ length: size() }, (_, i) => team.slots[i] ?? null);
      team.pins = Array.from({ length: size() }, (_, i) => Boolean(team.pins[i]));
    }
  }

  // 참가 인원이 다 들어갈 만큼 빈 팀을 만들어 둔다.
  function ensureTeams() {
    // 등급별 팀 수 한도까지만 만든다. 자리가 모자라면 남은 사람은 ‘팀에 없음’에 둔다.
    const need = Math.min(Math.max(2, Math.ceil(d.candidates.length / size())), Math.max(2, app.plan.limits.teams));
    if (d.teams.length >= need) return;
    while (d.teams.length < need) d.teams.push(emptyTeam());
    renameAuto(info());
  }

  // ‘함께’로 묶은 사람이 갈라지면 묶음을 푼다.
  function pruneGroups() {
    const before = d.groups.length;
    d.groups = d.groups
      .map((g) => ({ ...g, members: g.members.filter((pid) => d.candidates.includes(pid)) }))
      .filter((g) => g.members.length >= 2 && g.members.length <= size() && new Set(g.members.map((pid) => where(pid)?.t ?? -1)).size === 1);
    if (d.groups.length < before) toast("‘함께 묶기’가 풀렸습니다.");
  }

  function commit() {
    pruneGroups();
    renameAuto(info());
    change();
  }

  function vacate(pid) {
    const spot = where(pid);
    if (spot) { d.teams[spot.t].slots[spot.s] = null; d.teams[spot.t].pins[spot.s] = false; }
    return spot;
  }

  // 빈 자리를 골라 둔 상태면 그 자리에 넣고, 이어서 채울 다음 빈 자리를 고른다.
  function seatAtTarget(pid) {
    const { t, s } = target;
    vacate(pid);
    d.teams[t].slots[s] = pid;
    d.teams[t].pins[s] = false;
    const next = d.teams.map((_, i) => (t + i) % d.teams.length).find((i) => d.teams[i].slots.includes(null));
    target = next === undefined ? null : { t: next, s: d.teams[next].slots.indexOf(null) };
  }

  // 참가자로 올린다.
  function include(pids) {
    for (const pid of pids) {
      if (!d.candidates.includes(pid)) d.candidates.push(pid);
      if (target && !where(pid)) seatAtTarget(pid);
    }
    ensureTeams();
    commit();
  }

  async function remove(pid) {
    const spot = where(pid);
    if (spot && !await showConfirm(`${app.roster[pid]?.name}님은 ${d.teams[spot.t].name}에 있습니다. 팀에서도 뺄까요?`)) return screen.redraw();
    vacate(pid);
    d.candidates = d.candidates.filter((id) => id !== pid);
    if (picked === pid) picked = null;
    return commit();
  }

  function clearAll() {
    d.candidates = [];
    d.groups = [];
    d.teams.forEach((team) => { team.slots.fill(null); team.pins.fill(false); });
    picked = null;
    target = null;
  }

  // 왼쪽 사용자 목록에서 이름을 눌렀을 때.
  async function choose(player) {
    if (player.pid && d.candidates.includes(player.pid)) {
      if (!target) return remove(player.pid);
      seatAtTarget(player.pid);
      return commit();
    }
    const add = async () => {
      const pids = await ensureEntries(app, [player]);
      if (pids) include(pids);
    };
    const pair = player.pid ? null : linkable(app).find((x) => x.player.uid === player.uid);
    if (pair) return linkModal(app, [pair], (ids) => include(ids), add);
    return add();
  }

  function place(pid, t, s) {
    const from = where(pid);
    const other = d.teams[t].slots[s];
    picked = null;
    target = null;
    if (other === pid) return screen.redraw();
    d.teams[t].slots[s] = pid;
    d.teams[t].pins[s] = false;
    if (from) { d.teams[from.t].slots[from.s] = other; d.teams[from.t].pins[from.s] = false; }
    return commit();
  }

  function lastPlayers() {
    const last = app.matches.filter((m) => m.status === "ended").sort((a, b) => b.endedAt - a.endedAt)[0];
    const ids = (last?.result?.teams || []).flatMap((t) => t.players.filter(Boolean).map((p) => p.pid));
    return [...new Set(ids)].filter((pid) => app.roster[pid] && app.roster[pid].active !== false && canPlay(app, pid));
  }

  function paste() {
    const box = h("textarea", { rows: "12", placeholder: "닉네임을 한 줄에 하나씩\n(엑셀에서 복사해 붙여넣기)", "aria-label": "닉네임 목록" });
    const result = h("div", { class: "k-bulk-result" }, h("p", { class: "k-empty" }, "왼쪽에 붙여넣으면 결과가 여기에 나옵니다."));
    const replace = h("input", { type: "checkbox" });
    let hits = [];
    const group = (kind, title, names, extra) => h("section", { class: `k-found ${kind}` },
      h("h4", {}, title, h("span", { class: "k-chip" }, `${names.length}명`)),
      h("div", { class: "k-chips" }, names.map((name) => h("span", { class: "k-tag" }, name))), extra);
    box.addEventListener("input", () => {
      const index = new Map();
      for (const player of channelPlayers(app).filter((p) => p.active)) {
        for (const name of [player.account, ...player.prev, player.name]) index.set(normalizeName(name), player);
      }
      const lines = [...new Set(box.value.split(/[\n\t]/).map((line) => line.trim()).filter(Boolean))];
      hits = [...new Set(lines.map((line) => index.get(normalizeName(line))).filter(Boolean))];
      const missing = lines.filter((line) => !index.has(normalizeName(line)));
      result.replaceChildren(...[
        group("ok", "✅ 참가로 넣을 사람", hits.map((p) => p.name)),
        missing.length ? group("new", "❓ 채널 사용자가 아니라 빠짐", missing) : null
      ].filter(Boolean));
    });
    modal({
      title: "닉네임 붙여넣기", wide: true,
      body: [h("div", { class: "k-two-pane" }, box, result),
        h("label", { class: "k-check" }, replace, h("span", {}, "지금 참가자를 비우고, 붙여넣은 사람으로 바꾸기"))],
      actions: [{ label: "참가로 넣기", run: async () => {
        if (!hits.length) { toast("넣을 수 있는 사람이 없습니다.", "error"); return false; }
        // 명단에 같은 이름이 있는 사람은 넣기 전에 같은 사람인지 묻는다.
        const pairs = linkable(app).filter((pair) => hits.some((p) => !p.pid && p.uid === pair.player.uid));
        const pids = await ensureEntries(app, hits.filter((p) => p.pid || !pairs.some((pair) => pair.player.uid === p.uid)));
        if (!pids) return false;
        if (replace.checked) clearAll();
        include(pids);
        if (pairs.length) {
          setTimeout(() => linkModal(app, pairs, (ids) => include(ids), async () => {
            const more = await ensureEntries(app, pairs.map((pair) => pair.player));
            if (more) include(more);
          }), 0);
        }
        return true;
      } }]
    });
  }

  /* ---------- 자동 편성·경매 ---------- */

  const playable = () => d.candidates.filter((pid) => canPlay(app, pid));

  function skillOrder(people) {
    const grouped = new Set(d.groups.flatMap((g) => g.members));
    const general = d.candidates.filter((pid) => !grouped.has(pid) && people[pid]).sort();
    return orderBySkill(general, people, tiers(), seededRandom(d.seed)).concat(d.groups.flatMap((g) => g.members));
  }

  function autoFill(balance, relax = false) {
    const people = info();
    const candidates = playable();
    if (candidates.length < 2) return toast("참가자를 2명 이상 골라 주세요.", "error");
    const result = autoAssign({ mode: d.rules.mode, candidates, order: skillOrder(people), groups: d.groups, teams: d.teams, info: people, balance, relax });
    if (result.errors.length) {
      if (!relax && d.teams.some((t) => t.pins.some(Boolean))) {
        showConfirm(`${result.errors.join("\n")}\n\n고정을 유지한 채 자리 분류를 조정해서 편성할까요?`).then((ok) => { if (ok) autoFill(balance, true); });
        return;
      }
      return toast(result.errors[0], "error");
    }
    if (result.teams.length > app.plan.limits.teams) return toast(overText("팀", "teams", result.teams.length, app.plan, "팀"), "error");
    const teams = result.teams.map((item, i) => ({ ...(d.teams[i] || emptyTeam()), slots: item.slots, pins: item.pins }));
    const apply = () => { d.teams = teams; picked = null; target = null; renameAuto(info()); change(); };
    const body = [
      h("div", { class: "k-headcount three" },
        h("div", {}, h("small", {}, "팀"), h("b", {}, `${teams.length}팀`)),
        h("div", {}, h("small", {}, "가장 높은 팀 ↔ 낮은 팀"), h("b", {}, `${spreadOf(teams, people)}점 차이`)),
        h("div", {}, h("small", {}, "고정 때문에 옮긴 사람"), h("b", {}, `${result.moved || 0}명`))),
      lineup(teams, people)
    ];
    modal({
      title: balance ? "티어 균형으로 짠 결과" : "완전 랜덤 결과", body, size: "xwide",
      actions: [
        { label: "다시 뽑기", kind: "ghost", run: () => { d.seed += 1; setTimeout(() => autoFill(balance, relax), 0); return true; } },
        { label: "이대로 확정", run: () => { apply(); return true; } }
      ]
    });
  }

  function auction() {
    const people = info();
    const placed = d.teams.flatMap((team, t) => team.slots.map((pid, s) => (pid ? { pid, t, s } : null)).filter(Boolean));
    if (new Set(placed.map((x) => x.t)).size < 2) return toast("두 팀 이상에 선수가 배정되어 있어야 합니다.", "error");
    const select = () => h("select", {}, placed.map((x) => h("option", { value: x.pid }, `${d.teams[x.t].name} ${x.s + 1}번 · ${people[x.pid].name} (${people[x.pid].tierName})`)));
    const first = select();
    const second = select();
    second.value = placed.find((x) => x.t !== placed[0].t).pid;
    const payer = h("select", {});
    const amount = h("input", { type: "number", min: "1", step: "1", inputmode: "numeric", placeholder: "합의한 금액 (원)" });
    const memo = h("input", { maxlength: "100", placeholder: "메모 (선택)" });
    const preview = h("div", { class: "k-swap-after" });
    const swapped = () => {
      const a = where(first.value);
      const b = where(second.value);
      if (!a || !b || a.t === b.t) return null;
      const teams = clone(d.teams);
      teams[a.t].slots[a.s] = second.value;
      teams[b.t].slots[b.s] = first.value;
      return { a, b, teams };
    };
    const update = () => {
      const next = swapped();
      if (!next) { preview.textContent = "서로 다른 팀의 두 사람을 골라 주세요."; payer.replaceChildren(); return; }
      const previous = payer.value;
      payer.replaceChildren(...[next.a.t, next.b.t].map((t) => h("option", { value: d.teams[t].id }, `${d.teams[t].name}이(가) 지급`)));
      if ([...payer.options].some((o) => o.value === previous)) payer.value = previous;
      preview.replaceChildren(...[next.a.t, next.b.t].map((t) => {
        const before = teamBase(snapshotPlayers(d.teams[t], people), d.rules);
        const after = teamBase(snapshotPlayers(next.teams[t], people), d.rules);
        return h("div", {}, h("small", {}, "바꾼 뒤"), h("b", {}, d.teams[t].name),
          h("span", {}, next.teams[t].slots.filter(Boolean).map((pid) => people[pid].name).join(" · ")),
          h("em", {}, d.rules.scoreOnly ? `티어 합 ${before.goalSum} → ${after.goalSum}` : `목표 ${before.target} → ${after.target}`));
      }));
    };
    first.addEventListener("change", update);
    second.addEventListener("change", update);
    update();
    modal({
      title: "경매 교체", wide: true,
      body: [h("div", { class: "k-swap" }, field("선수 1", first), h("span", { "aria-hidden": "true" }, "⇄"), field("선수 2", second)),
        preview,
        h("div", { class: "k-two-pane even" }, field("지급하는 팀", payer), field("금액 (원)", amount)),
        field("메모", memo)],
      actions: [{ label: "교체 확정", run: async () => {
        const next = swapped();
        const value = parseCount(amount.value);
        if (!next) return false;
        if (!value) { toast("금액을 1원 이상 정수로 입력해 주세요.", "error"); return false; }
        for (const spot of [next.a, next.b]) {
          if (d.teams[spot.t].pins[spot.s]) { toast("고정을 먼저 풀어 주세요.", "error"); return false; }
        }
        for (const group of d.groups) {
          if (group.members.includes(first.value) !== group.members.includes(second.value)) { toast("묶음이 갈라집니다. 묶음을 먼저 해제해 주세요.", "error"); return false; }
        }
        const receiver = d.teams[next.a.t].id === payer.value ? d.teams[next.b.t] : d.teams[next.a.t];
        const payerTeam = d.teams.find((t) => t.id === payer.value);
        if (!await showConfirm(`${payerTeam.name} → ${receiver.name}\n${value.toLocaleString("ko-KR")}원\n${people[first.value].name} ↔ ${people[second.value].name}`, { title: "이대로 교체할까요?" })) return false;
        const side = (pid, spot) => ({ pid, name: people[pid].name, teamId: d.teams[spot.t].id, teamName: d.teams[spot.t].name, slot: spot.s });
        const record = { a: side(first.value, next.a), b: side(second.value, next.b), payer: payerTeam.name, receiver: receiver.name, amount: value, memo: memo.value.trim() };
        await chain;
        const teams = next.teams;
        const before = d.teams;
        d.teams = teams;
        renameAuto(people);
        const rev = await run(() => store.confirmSwap(matchId, d.teams, record, d.rev), "교체했습니다.");
        if (!rev) { d.teams = before; return false; }
        d.rev = rev;
        screen.redraw();
        return true;
      } }]
    });
  }

  async function auctionHistory() {
    const records = await run(() => store.listAuctions(matchId));
    if (!records) return;
    const list = records === true ? [] : records;
    const done = list.filter((r) => r.status === "done");
    const close = modal({
      title: "경매 내역", wide: true,
      sub: list.length ? `교체 ${done.length}건 · 합계 ${done.reduce((sum, r) => sum + r.amount, 0).toLocaleString("ko-KR")}원` : null,
      body: list.length ? list.map((r) => h("div", { class: `k-deal ${r.status === "cancelled" ? "off" : ""}` },
        h("b", {}, `${r.amount.toLocaleString("ko-KR")}원`),
        h("div", {},
          h("span", {}, `${r.a.name} (${r.a.teamName}) ⇄ ${r.b.name} (${r.b.teamName})`),
          h("small", {}, [`${r.payer} → ${r.receiver} 지급`, r.memo].filter(Boolean).join(" · ")),
          h("small", {}, `${dateText(r.at)} ${r.byName}${r.status === "cancelled" ? ` · 취소: ${r.cancelReason}` : ""}`)),
        r.status === "done" ? button("취소", async () => {
          close();
          const spotA = where(r.a.pid);
          const spotB = where(r.b.pid);
          if (!spotA || !spotB || d.teams[spotA.t].id !== r.b.teamId || spotA.s !== r.b.slot || d.teams[spotB.t].id !== r.a.teamId || spotB.s !== r.a.slot) {
            return toast("이후에 편성이 바뀌어 자동으로 취소할 수 없습니다.", "error");
          }
          const reason = await askText("경매 취소", "취소 사유를 입력해 주세요.");
          if (reason === null) return;
          await chain;
          const before = clone(d.teams);
          d.teams[spotA.t].slots[spotA.s] = r.b.pid;
          d.teams[spotB.t].slots[spotB.s] = r.a.pid;
          renameAuto(info());
          if (await run(() => store.cancelSwap(matchId, r.id, d.teams, reason, d.rev), "경매를 취소했습니다.")) d.rev += 1;
          else d.teams = before;
          screen.redraw();
        }, "ghost small") : null)) : h("p", { class: "k-empty" }, "내역이 없습니다.")
    });
  }

  function fillLeft() {
    const people = info();
    const candidates = playable();
    const result = fillRemaining({ mode: d.rules.mode, candidates, order: skillOrder(people), groups: d.groups, teams: d.teams, info: people });
    if (result.errors.length) return toast(result.errors[0], "error");
    if (result.teams.length > app.plan.limits.teams) return toast(overText("팀", "teams", result.teams.length, app.plan, "팀"), "error");
    d.teams = result.teams.map((item, i) => ({ ...(d.teams[i] || emptyTeam()), slots: item.slots, pins: item.pins }));
    picked = null;
    target = null;
    renameAuto(info());
    return change();
  }

  // 자리별 뽑기: s번 자리만 채운다. 이미 다 찬 자리는 다시 섞는다.
  async function drawAt(s) {
    const people = info();
    const candidates = playable().filter((pid) => people[pid]);
    if (!candidates.length) return toast("참가자를 먼저 골라 주세요.", "error");
    if (d.teams.length && d.teams.every((team) => team.slots[s])
      && !await showConfirm(`${s + 1}번 자리를 다시 뽑습니다.`, { confirmText: "다시 뽑기" })) return undefined;
    const result = drawSlot({ slot: s, candidates, order: orderBySkill(candidates, people, tiers(), Math.random), teams: d.teams });
    if (result.kind === "none") return toast("뽑을 사람이 없습니다.", "error");
    d.teams.forEach((team, t) => { team.slots = result.teams[t].slots; team.pins = result.teams[t].pins; });
    picked = null;
    target = null;
    return commit();
  }

  async function rename(teamId) {
    const before = d.teams.find((t) => t.id === teamId);
    const name = await askText("팀 이름", "비워 두면 자동으로 정해집니다.", { required: false, value: before.custom ? before.name : "" });
    const team = d.teams.find((t) => t.id === teamId);
    if (name === null || !team) return;
    team.custom = Boolean(name);
    if (name) team.name = name.slice(0, 30);
    renameAuto(info());
    change();
  }

  /* ---------- 시작 ---------- */

  function check(people) {
    const errors = [];
    const warnings = [];
    const used = d.teams.filter((team) => team.slots.some(Boolean));
    if (!used.length) errors.push("팀을 짜면 바로 시작할 수 있습니다.");
    if (used.length > app.plan.limits.teams) errors.push(overText("팀", "teams", used.length, app.plan, "팀"));
    if (!d.title) errors.push("회차 이름을 입력해 주세요.");
    const names = used.map((t) => normalizeName(t.name));
    if (new Set(names).size !== names.length) errors.push("팀 이름이 겹칩니다.");
    for (const team of used) {
      const strangers = team.slots.filter((pid) => pid && people[pid].blocked).map((pid) => people[pid].name);
      if (strangers.length) errors.push(`${team.name}: ${strangers.join(", ")}님은 채널 사용자 계정이 연결되지 않았습니다.`);
      const count = team.slots.filter(Boolean).length;
      if (count < size()) warnings.push(`${team.name}: ${count}/${size()}명`);
    }
    for (const group of new Set(d.rules.rotation)) {
      if (!d.maps.some((m) => m.group === group && m.active !== false)) errors.push(`${group === "BR" ? "배틀로얄" : "사녹"} 맵이 하나도 없습니다.`);
    }
    for (const group of d.groups) {
      const homes = new Set(group.members.map((pid) => where(pid)?.t ?? "none"));
      if (homes.size > 1) errors.push(`묶음(${group.members.map((pid) => people[pid]?.name).join(", ")})이 서로 다른 팀에 있습니다.`);
    }
    const left = d.candidates.filter((pid) => !where(pid));
    if (left.length) warnings.push(`팀에 없는 ${left.length}명은 참가에서 빠집니다: ${left.map((pid) => people[pid]?.name).join(", ")}`);
    if (app.state.activeMatchId) errors.push("진행 중인 다른 회차가 있습니다. 먼저 종료해 주세요.");
    return { errors, warnings, used };
  }

  // 등급에 없는 기능은 잠금 표시를 달고, 눌러도 알림만 띄운다.
  const lock = (allowed, label, onclick, kind, extra = {}) => (allowed
    ? button(label, onclick, kind, extra)
    : button(`🔒 ${label.replace(/^[^\p{L}\p{N}]+/u, "")}`, () => toast(PAID_ONLY), "ghost locked", { ...extra, disabled: false }));

  const tierClass = (person) => (person.tierId ? `k-t${person.tierOrder % 6}` : "k-tn");
  const tierMark = (person) => (person.tierId ? person.tierName.match(/^\d+/)?.[0] || person.tierName.slice(0, 1) : "?");

  // 확정·시작 전에 보여 주는 팀 구성.
  const lineup = (teams, people) => h("ul", { class: "k-lineup" }, teams.map((team, i) => {
    const players = snapshotPlayers(team, people);
    const base = teamBase(players, d.rules);
    const name = team.custom ? team.name : autoTeamName(players);
    return h("li", {},
      h("header", {}, h("i", {}, i + 1), h("b", { title: name }, name)),
      h("ul", {}, team.slots.filter(Boolean).map((pid) => h("li", {},
        h("i", { class: tierClass(people[pid]) }, tierMark(people[pid])), h("span", {}, people[pid].name)))),
      h("dl", {}, (d.rules.scoreOnly ? [["티어 합", base.goalSum]]
        : [["합계", base.goalSum], ["기준", base.base], ["보정", base.extra ? `+${base.extra}` : "0"], ["목표", base.base > 0 ? base.target : "없음"]])
        .map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value)))));
  }));

  function startDialog() {
    const people = info();
    const { errors, warnings, used } = check(people);
    if (errors.length) return toast(errors[0], "error");
    const playing = used.reduce((sum, team) => sum + team.slots.filter(Boolean).length, 0);
    return modal({
      title: "경기를 시작할까요?", size: "xwide",
      sub: `${used.length}팀 · ${playing}명. 시작한 뒤에는 팀 구성과 로테이션을 바꿀 수 없습니다.`,
      body: [
        warnings.map((w) => h("div", { class: "k-notice warn" }, w)),
        lineup(used, people),
        ruleList(d.rules, [["맵", d.maps.map((m) => m.name).join(", ") || "없음"]])
      ],
      actions: [{ label: "▶ 경기 시작", run: async () => {
        await chain;
        const teams = used.map((team) => ({ id: team.id, name: team.name, players: snapshotPlayers(team, people) }));
        if (!await run(() => store.startMatch(matchId, teams, app.roster, d.rev), "경기를 시작했습니다.")) return false;
        app.go("home");
        return true;
      } }]
    });
  }

  /* ---------- 화면 ---------- */

  // 위쪽: 회차 이름과 규칙 요약. 규칙은 바꿀 때만 펼친다.
  function headPanel() {
    const rules = d.rules;
    const maps = app.settings.maps.filter((m) => m.active !== false || d.maps.some((x) => x.id === m.id));
    const chips = [
      MODE_LABEL[rules.mode], rules.scoreOnly ? "점수만 비교" : `목표 ${rules.goalPct / 100}%`, `치킨 ${rules.chickenBR} · ${rules.chickenSN}점`,
      rules.botOn ? `봇킬 ${rules.botFree}킬 인정` : "봇킬 차감 없음",
      `로테이션 ${rules.rotation.map((group) => GROUP_SHORT[group]).join(" → ")}`, `맵 ${d.maps.length}개`
    ];
    return h("section", { class: "panel k-setup-head" },
      h("div", { class: "k-setup-line" },
        h("input", { class: "k-setup-title", value: d.title, maxlength: "40", "data-keep": "title", "aria-label": "회차 이름", placeholder: "회차 이름",
          onchange: (e) => { d.title = e.target.value.trim(); change(); } }),
        h("div", { class: "k-rule-chips" }, chips.map((text) => h("span", {}, text))),
        button(rulesOpen ? "규칙 접기 ▴" : "규칙 바꾸기 ▾", () => { rulesOpen = !rulesOpen; screen.redraw(); }, "ghost", { "aria-expanded": String(rulesOpen) })),
      rulesOpen ? h("div", { class: "k-rule-grid" },
        h("section", { class: "k-rule-sec basic" },
          h("h3", {}, "이번 회차에서 쓰는 맵"),
          h("div", { class: "k-map-toggles" }, maps.map((m) => h("label", { class: "k-toggle-chip" },
            h("input", { type: "checkbox", checked: d.maps.some((x) => x.id === m.id), onchange: (e) => {
              d.maps = e.target.checked ? [...d.maps, clone(m)] : d.maps.filter((x) => x.id !== m.id);
              change();
            } }),
            h("span", {}, m.name),
            h("i", { class: `k-group ${m.group}` }, GROUP_SHORT[m.group]))))),
        rulesForm(d.rules, (key) => { if (key === "mode") { fitSlots(); ensureTeams(); commit(); } else change(); })) : null);
  }

  // 아래쪽: 채널 사용자 전체. 누르면 참가·제외.
  function poolPanel(people, spots) {
    const players = channelPlayers(app);
    const chosen = new Set(d.candidates);
    const shown = players.filter((p) => p.active || chosen.has(p.pid));
    const query = normalizeName(search);
    const namesOf = (p) => [p.name, p.account, ...p.prev];
    const matches = (p) => !query || namesOf(p).some((n) => normalizeName(n).includes(query));
    const rows = [...tiers().map((t, i) => ({ id: t.id, label: t.name, cls: `c${i % 6}`, note: `목표 ${num(t.goal)} · 사망 −${num(t.death)}` })), { id: null, label: "미배정", cls: "cn", note: "개별 점수" }]
      .map((row) => {
        const all = shown.filter((p) => (tiers().some((t) => t.id === p.tier) ? p.tier : null) === row.id);
        return { ...row, all, list: all.filter(matches) };
      });
    const last = app.members ? lastPlayers() : [];
    const blocked = d.candidates.filter((pid) => people[pid]?.blocked);

    const chip = (player) => {
      const spot = spots.get(player.pid);
      const on = chosen.has(player.pid);
      return h("button", {
        type: "button", class: `k-chipname ${on ? "on" : "off"}`, "aria-pressed": String(on),
        title: `${player.name}${player.account !== player.name ? ` (계정 ${player.account})` : ""} · ${on ? (spot ? `${spot.t + 1}팀` : "참가, 팀 없음") : "눌러서 참가"}`,
        ...(on ? { draggable: "true", ondragstart: (e) => e.dataTransfer.setData("text/plain", player.pid) } : {}),
        onclick: () => choose(player)
      }, h("span", {}, player.name), on ? h("small", {}, spot ? `${spot.t + 1}팀` : "✓") : null);
    };

    const enter = (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      // 검색칸은 다시 만들지 않고 계속 쓰므로, 목록은 누른 시점에 새로 읽는다.
      const key = normalizeName(search);
      if (!key) return;
      const everyone = channelPlayers(app).filter((p) => p.active);
      const near = everyone.filter((p) => namesOf(p).some((n) => normalizeName(n).includes(key)));
      const hit = everyone.find((p) => normalizeName(p.name) === key) || (near.length === 1 ? near[0] : null);
      if (!hit) return toast(near.length ? "여러 명이 검색됩니다. 이름을 더 입력해 주세요." : "채널 사용자 중에 없는 이름입니다.", "error");
      search = "";
      if (!target && d.candidates.includes(hit.pid)) { toast(`${hit.name}님은 이미 참가 중입니다.`); return screen.redraw(); }
      choose(hit);
      return screen.redraw();
    };

    // 티어 줄에는 참가하는 사람만 둔다. 참가 안 하는 사람은 맨 아래 "불참" 줄에 접어 두고, 검색할 때만 함께 찾는다.
    const searching = Boolean(query);
    const offRows = rows.map((row) => ({ ...row, view: row.all.filter((p) => !chosen.has(p.pid)) })).filter((row) => row.view.length);
    const offCount = offRows.reduce((sum, row) => sum + row.view.length, 0);
    const showOff = !searching && offCount > 0;
    const offUnfolded = showOff && (offOpen || !chosen.size); // 참가자가 없을 때는 처음부터 펼쳐 둔다
    const onRows = rows.map((row) => ({ ...row, view: searching ? row.list : row.list.filter((p) => chosen.has(p.pid)) })).filter((row) => row.view.length);
    const tierCard = (row, view, count, extra = "") => h("section", { class: `k-column ${row.cls} ${extra}`.trim() },
      h("header", {}, h("b", {}, row.label), h("span", { class: "k-chip" }, count), extra ? null : h("small", {}, row.note)),
      h("div", { class: "k-names" }, view.map(chip)));

    // 티어 화면과 같은 모양: 티어마다 한 줄 카드, 왼쪽에 티어 이름, 오른쪽에 이름이 가로로 펼쳐진다.
    return h("div", { class: "k-pool" },
      h("section", { class: "panel k-pool-bar" },
        h("div", { class: "k-pool-line" },
          h("div", { class: "k-pool-head" }, h("b", {}, `참가 ${chosen.size}명`), h("small", {}, `채널 사용자 ${players.length}명`)),
          h("input", { type: "search", class: "k-find", placeholder: "이름 검색 후 Enter", "aria-label": "채널 사용자 검색", value: search, "data-keep": "find",
            oninput: (e) => { search = e.target.value; screen.redraw(); }, onkeydown: enter }),
          h("div", { class: "k-pool-actions" },
            button("지난 회차 참가자", () => include(lastPlayers()), "ghost small", { disabled: !last.length, title: "지난 회차에 뛴 사람을 모두 참가로 넣습니다" }),
            button("붙여넣기", paste, "ghost small"),
            button("모두 빼기", async () => {
              if (!await showConfirm("참가자를 모두 빼고 팀을 비웁니다.", { confirmText: "모두 빼기" })) return;
              clearAll();
              commit();
            }, "ghost small", { disabled: !chosen.size }))),
        app.members ? linkNotice(app, () => screen.redraw()) : h("p", { class: "k-empty hn-wait-inline" }, "채널 사용자를 불러오는 중입니다…"),
        blocked.length ? h("div", { class: "k-notice bad k-blocked" },
          h("b", {}, `참가할 수 없는 ${blocked.length}명`),
          h("small", {}, "채널 사용자 계정이 연결되어 있지 않습니다."),
          h("div", { class: "k-chips" }, blocked.map((pid) => button(`${people[pid].name} ✕`, () => remove(pid), "ghost small")))) : null),
      h("div", { class: "k-columns" },
        onRows.map((row) => tierCard(row, row.view, `${row.all.filter((p) => chosen.has(p.pid)).length}/${row.all.length}`)),
        showOff && chosen.size ? h("button", {
          type: "button", class: "k-off-bar", "aria-expanded": String(offUnfolded),
          onclick: () => { offOpen = !offOpen; screen.redraw(); }
        }, h("b", {}, `불참 ${offCount}명`), h("span", {}, offUnfolded ? "▴" : "▾")) : null,
        offUnfolded ? offRows.map((row) => tierCard(row, row.view, `${row.view.length}명`, "k-off-col")) : null),
      app.members && !shown.length ? h("p", { class: "k-empty" }, "승인된 채널 사용자가 없습니다.") : null,
      query && shown.length && !shown.some(matches) ? h("p", { class: "k-empty" }, "채널 사용자 중에 없는 이름입니다.") : null);
  }

  // 미배정인 참가자는 여기서 티어를 정하거나 이번 회차 점수를 넣는다. 명단에서 정해 둔 개별 점수가 처음 값이다.
  function pointsPanel(people) {
    const untiered = d.candidates.filter((pid) => people[pid] && !people[pid].tierId && !people[pid].missing);
    if (!untiered.length) return null;
    // 칸 앞에 이름표를 붙여 어느 쪽이 목표이고 사망인지 바로 알아보게 한다.
    const point = (pid, key, label) => h("label", { class: "k-point" }, h("span", {}, label), h("input", {
      type: "number", min: "0", inputmode: "numeric", value: people[pid][key] ?? "", "data-keep": `${pid}-${key}`, "aria-label": `${people[pid].name} ${key === "goal" ? "목표 점수" : "사망 감점"}`,
      onchange: (e) => {
        const value = parseCount(e.target.value);
        d.manual[pid] = { ...d.manual[pid], [key]: Number.isNaN(value) ? null : value };
        change();
      }
    }));
    const assign = (pid) => h("select", { "aria-label": `${people[pid].name} 티어 정하기`, onchange: async (e) => {
      const tier = e.target.value;
      if (!await run(() => store.saveRoster({ [pid]: { tier } }))) return;
      app.roster[pid] = { ...app.roster[pid], tier };
      store.log("티어 변경", `${app.roster[pid].name} → ${tiers().find((t) => t.id === tier)?.name}`);
      screen.redraw();
    } }, h("option", { value: "" }, "티어 정하기"), tiers().map((t) => h("option", { value: t.id }, t.name)));
    return h("section", { class: "panel k-untiered" },
      h("h4", {}, `티어가 없는 ${untiered.length}명`),
      h("div", { class: "k-untiered-list" }, untiered.map((pid) => h("div", {},
        h("b", {}, people[pid].name), assign(pid), d.rules.scoreOnly ? null : point(pid, "goal", "목표"), point(pid, "death", "사망 −")))));
  }

  function boardPanel(people, spots) {
    const chosen = d.candidates.filter((pid) => people[pid]);
    const waiting = chosen.filter((pid) => !spots.has(pid));
    const pick = (pid) => { picked = picked === pid ? null : pid; target = null; screen.redraw(); };
    const drag = (pid) => ({ draggable: "true", ondragstart: (e) => e.dataTransfer.setData("text/plain", pid) });
    const query = normalizeName(search);
    const hit = (pid) => Boolean(query) && [people[pid].name, ...(app.roster[pid]?.prev || [])].some((name) => normalizeName(name).includes(query));

    // 가장 흔한 티어 합과 다른 팀을 표시해 균형을 한눈에 보게 한다.
    const sums = d.teams.filter((team) => team.slots.every(Boolean)).map((team) => teamBase(snapshotPlayers(team, people), d.rules).goalSum);
    const times = (value) => sums.filter((sum) => sum === value).length;
    const usual = sums.length ? [...sums].sort((a, b) => times(b) - times(a) || a - b)[0] : null;
    const range = sums.length ? (Math.min(...sums) === Math.max(...sums) ? `${sums[0]}` : `${Math.min(...sums)}~${Math.max(...sums)}`) : "—";

    const cards = d.teams.map((team, t) => {
      const base = teamBase(snapshotPlayers(team, people), d.rules);
      const members = team.slots.filter(Boolean);
      const bad = members.some((pid) => people[pid].blocked);
      const level = members.length === size() && base.goalSum !== usual ? (base.goalSum > usual ? "high" : "low") : "";
      const tied = d.groups.find((g) => g.members.some((pid) => members.includes(pid)));
      return h("section", { class: `k-team-card ${bad ? "bad" : level}` },
        h("header", { title: `티어 합 ${base.goalSum} · 기준 ${base.base}${base.extra ? ` (보정 +${base.extra})` : ""} · 목표 ${base.target}` },
          h("i", { class: team.name === `${t + 1}팀` ? "dup" : "" }, t + 1),
          h("button", { type: "button", class: "k-team-title", title: "팀 이름 바꾸기", onclick: () => rename(team.id) }, team.name),
          members.length >= 2 ? button("🔗", () => {
            if (tied) d.groups = d.groups.filter((g) => g !== tied);
            else d.groups.push({ id: newId("g"), members: [...members] });
            change();
          }, `ghost small k-tie ${tied ? "on" : ""}`, { "aria-pressed": String(Boolean(tied)), "aria-label": `${t + 1}번 팀 함께 묶기`, title: tied ? "묶음: 다시 짜도 함께 갑니다 (눌러서 풀기)" : "다시 짜도 이 사람들은 함께 가게 묶기" }) : null,
          !members.length && d.teams.length > 2
            ? button("✕", () => { d.teams.splice(t, 1); target = null; renameAuto(info()); change(); }, "ghost small", { title: "빈 팀 삭제", "aria-label": `${t + 1}번 팀 삭제` })
            : h("b", {}, `${level === "high" ? "▲" : level === "low" ? "▼" : ""}${base.goalSum}`)),
        team.slots.map((pid, s) => {
          const aimed = Boolean(target && target.t === t && target.s === s);
          return h("button", {
            type: "button",
            class: `k-slot ${pid ? "" : "empty"} ${pid && picked === pid ? "picked" : ""} ${picked && !pid ? "drop" : ""} ${aimed ? "target" : ""} ${pid && hit(pid) ? "hit" : ""}`,
            "aria-label": `${t + 1}번 팀 ${s + 1}번 자리 ${pid ? people[pid].name : "비어 있음"}${team.pins[s] ? " (고정)" : ""}`,
            ...(pid ? { ...drag(pid), title: `${people[pid].name} · ${people[pid].tierName}` } : {}),
            ondragover: (e) => e.preventDefault(),
            ondrop: (e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (d.candidates.includes(id)) place(id, t, s); },
            onclick: () => {
              if (picked) return place(picked, t, s);
              if (pid) return pick(pid);
              target = aimed ? null : { t, s };
              return screen.redraw();
            }
          }, pid ? [h("i", { class: tierClass(people[pid]) }, tierMark(people[pid])), h("span", {}, people[pid].name), team.pins[s] ? "📌" : null] : h("em", {}, aimed ? "왼쪽에서 고르세요" : "빈 자리"));
        }));
    });

    const who = picked ? people[picked] : null;
    const spot = who ? spots.get(picked) : null;
    const takeOut = () => { vacate(picked); picked = null; commit(); };
    let bar;
    if (who) {
      bar = [
        h("span", {}, h("b", {}, who.name), ` · ${who.tierName} ${who.goal ?? 0}점 · 사망 −${who.death ?? 0} · ${spot ? d.teams[spot.t].name : "아직 팀 없음"}`),
        h("small", {}, spot ? "옮길 자리를 누르세요" : "넣을 자리를 누르세요"),
        spot ? button(d.teams[spot.t].pins[spot.s] ? "📌 고정 풀기" : "📌 자리 고정", () => { d.teams[spot.t].pins[spot.s] = !d.teams[spot.t].pins[spot.s]; change(); },
          "ghost small", { title: "다시 짤 때 이 자리를 그대로 둡니다", "aria-pressed": String(Boolean(d.teams[spot.t].pins[spot.s])) }) : null,
        spot ? button("팀에서 빼기", takeOut, "ghost small") : null,
        button("오늘 불참", () => remove(picked), "ghost small out"),
        button("선택 해제", () => pick(picked), "ghost small")
      ];
    } else if (target) {
      bar = [
        h("span", {}, h("b", {}, `${target.t + 1}팀 ${target.s + 1}번 자리`), " 채우는 중"),
        button("그만 넣기", () => { target = null; screen.redraw(); }, "ghost small")
      ];
    }

    // 휴대폰에서는 이름을 누르면 팀 목록이 아래에서 올라와, 위아래로 오가지 않고 넣는다.
    const drawer = who ? h("div", { class: "k-drawer", role: "dialog", "aria-label": `${who.name} 팀 고르기` },
      h("header", {},
        h("b", {}, who.name),
        h("small", {}, `${who.tierName} · ${spot ? d.teams[spot.t].name : "아직 팀 없음"}`),
        spot ? button("빼기", takeOut, "ghost small out") : null,
        button("닫기", () => pick(picked), "ghost small")),
      d.teams.map((team, t) => h("div", { class: "k-drawer-team" },
        h("span", {}, h("b", {}, `${t + 1}팀`), h("small", {}, `${teamBase(snapshotPlayers(team, people), d.rules).goalSum}점`)),
        team.slots.map((pid, s) => button(pid ? people[pid].name : "＋ 빈 자리", () => place(picked, t, s), pid === picked ? "on small" : pid ? "ghost small" : "small"))))) : null;

    const stat = (label, value, kind = "", title) => h("div", { class: `k-stat ${kind}`, title }, h("small", {}, label), h("b", {}, value));

    return h("div", { class: `k-board ${who ? "k-has-drawer" : ""}` },
      h("div", { class: "k-board-head" },
        stat("팀에 없음", `${waiting.length}명`, waiting.length ? "warn" : chosen.length ? "good" : ""),
        stat("팀", `${d.teams.length}/${app.plan.limits.teams}팀`, d.teams.length > app.plan.limits.teams ? "warn" : ""),
        stat("팀 점수", range, "", "가득 찬 팀의 티어 점수 합"),
        h("span", { class: "k-grow" }),
        // 잠긴 기능도 눌러 볼 수 있다. 누르면 유료 채널 기능이라고만 알려 준다.
        lock(app.plan.limits.balance, "⚖ 티어 균형으로 팀 짜기", () => autoFill(true), "primary", { disabled: playable().length < 2 }),
        button("남은 사람만 채우기", fillLeft, "ghost", { disabled: !waiting.length })),
      // 자리마다 따로 뽑는다. 1번 자리는 높은 티어, 그다음 자리는 그 아래 티어. 숫자는 채워진 팀 수.
      size() > 1 ? h("div", { class: "k-draw" },
        h("b", {}, "자리별 뽑기"),
        Array.from({ length: size() }, (_, s) => {
          const filled = d.teams.filter((team) => team.slots[s]).length;
          const done = d.teams.length > 0 && filled === d.teams.length;
          return button([`${s + 1}번 자리 ${done ? "다시 뽑기" : "뽑기"}`, h("small", {}, `${filled}/${d.teams.length}`)], () => drawAt(s),
            done ? "ghost" : "primary", { disabled: playable().length < 1 });
        })) : null,
      h("div", { class: "k-board-tools" },
        button("🎲 완전 랜덤", () => autoFill(false), app.plan.limits.balance ? "ghost small" : "primary small"),
        lock(app.plan.limits.auction, "💰 경매 교체", auction, "ghost small"),
        lock(app.plan.limits.auction, "경매 내역", auctionHistory, "ghost small"),
        button("+ 팀", () => {
          if (isFull(d.teams.length, app.plan.limits.teams)) return toast(fullText("팀", "teams", d.teams.length, app.plan, "팀"), "error");
          d.teams.push(emptyTeam()); renameAuto(info()); change();
        }, "ghost small"),
        button("팀 비우기", () => { d.teams.forEach((team) => team.slots.forEach((_, s) => { if (!team.pins[s]) team.slots[s] = null; })); picked = null; target = null; commit(); }, "ghost small")),
      waiting.length ? h("div", { class: "k-tray" },
        h("b", {}, `팀에 없는 참가자 ${waiting.length}명`),
        h("div", {}, waiting.map((pid) => h("button", {
          type: "button", class: `k-waiting ${picked === pid ? "picked" : ""} ${hit(pid) ? "hit" : ""}`, ...drag(pid), "aria-pressed": String(picked === pid),
          onclick: () => pick(pid)
        }, h("i", { class: tierClass(people[pid]) }, tierMark(people[pid])), people[pid].name)))) : null,
      pointsPanel(people),
      bar ? h("div", { class: "k-pick on" }, bar) : null,
      h("div", { class: `k-team-grid ${d.rules.mode}`, style: `--size:${size()}` }, cards),
      drawer);
  }

  function footer(people) {
    const { errors, warnings, used } = check(people);
    const playing = used.reduce((sum, team) => sum + team.slots.filter(Boolean).length, 0);
    return h("div", { class: "k-foot k-setup-foot" },
      button("회차 삭제", async () => {
        if (await showConfirm("준비 중인 회차를 삭제합니다.", { danger: true, confirmText: "삭제" })) {
          await chain;
          if (await run(() => store.deleteMatch(matchId, "준비 취소"), "삭제했습니다.")) app.go("home");
        }
      }, "ghost"),
      h("span", { class: `k-grow ${errors.length && used.length ? "k-foot-error" : "muted"}` },
        errors[0] || `${used.length}팀 · ${playing}명 준비됨${warnings.length ? ` · 확인할 것 ${warnings.length}건` : ""}`),
      button("▶ 경기 시작", startDialog, "primary big", { disabled: errors.length > 0 }));
  }

  function render() {
    load();
    const match = app.match(matchId);
    if (!app.isManager) return h("p", { class: "k-empty" }, "관리자만 볼 수 있습니다.");
    if (!match || !d) return h("p", { class: app.ready ? "k-empty" : "k-empty hn-wait" }, app.ready ? "회차를 찾을 수 없습니다." : "불러오는 중입니다…");
    if (match.status !== "draft") return h("div", { class: "panel" }, h("p", {}, "이미 시작한 회차입니다."), button("홈으로", () => app.go("home")));
    app.watchMembers();

    // 아직 아무것도 저장하지 않은 새 회차는 지난 회차 참가자를 채워 둔다.
    if (!prefilled && app.ready && app.members && !match.candidates?.length && !match.teams?.length && !d.candidates.length) {
      prefilled = true;
      const pids = lastPlayers();
      if (pids.length) {
        d.candidates = pids;
        ensureTeams();
        save();
        toast(`지난 회차 참가자 ${pids.length}명을 채웠습니다. 안 온 사람은 눌러서 빼 주세요.`);
      }
    }
    ensureTeams();

    const people = info();
    const spots = new Map();
    d.teams.forEach((team, t) => team.slots.forEach((pid, s) => { if (pid) spots.set(pid, { t, s }); }));
    return [
      headPanel(),
      h("div", { class: "k-builder" }, boardPanel(people, spots), poolPanel(people, spots)),
      footer(people)
    ];
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
