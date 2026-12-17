// 회차 준비: ① 규칙 → ② 참가자 → ③ 팀 편성 → ④ 확인·시작

import * as store from "./store.js";
import { MODE_LABEL, TEAM_SIZE, autoTeamName, newId, normalizeName, num, parseCount, teamBase } from "./calc.js";
import { autoAssign, fillRemaining, orderBySkill, seededRandom, splitSlots, spreadOf } from "./assign.js";
import { rulesForm, rulesSummary } from "./forms.js";
import { askText, button, dateText, field, h, liveView, modal, run, showConfirm, toast } from "./ui.js";

const STEPS = ["규칙", "참가자", "팀 편성", "확인·시작"];
const clone = (value) => JSON.parse(JSON.stringify(value));

export function setupView(app, root, { matchId }) {
  let d = null;
  let step = Number(sessionStorage.getItem(`killStep:${matchId}`)) || 1;
  let chain = Promise.resolve();
  let saving = 0;
  let search = "";
  let picked = null;
  let grouping = null; // 묶음을 고르는 중이면 Set
  let find = ""; // 팀 편성에서 이름 찾기
  let poolBySlot = false; // 명단을 자리 후보별로 볼지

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
        goal: tier ? num(tier.goal) : d.manual[pid]?.goal ?? null,
        death: tier ? num(tier.death) : d.manual[pid]?.death ?? null,
        missing: !person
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

  /* ---------- ① 규칙 ---------- */

  function fitSlots() {
    for (const team of d.teams) {
      team.slots = Array.from({ length: size() }, (_, i) => team.slots[i] ?? null);
      team.pins = Array.from({ length: size() }, (_, i) => Boolean(team.pins[i]));
    }
    d.groups = d.groups.filter((g) => g.members.length <= size());
  }

  function stepRules() {
    const maps = app.settings.maps.filter((m) => m.active !== false || d.maps.some((x) => x.id === m.id));
    return h("section", { class: "panel" },
      field("회차 이름", h("input", { value: d.title, maxlength: "40", "data-keep": "title",
        onchange: (e) => { d.title = e.target.value.trim(); change(); } })),
      rulesForm(d.rules, (key) => { if (key === "mode") fitSlots(); save(); }),
      h("div", { class: "k-field" }, h("span", {}, "이번 회차에서 쓰는 맵"),
        h("div", { class: "k-row wrap" }, maps.map((m) => h("label", { class: "k-check inline" },
          h("input", { type: "checkbox", checked: d.maps.some((x) => x.id === m.id), onchange: (e) => {
            d.maps = e.target.checked ? [...d.maps, clone(m)] : d.maps.filter((x) => x.id !== m.id);
            change();
          } }),
          h("span", {}, m.name)))),
        h("small", {}, "맵 추가·이름 변경은 설정 화면에서 합니다.")));
  }

  /* ---------- ② 참가자 ---------- */

  async function toggle(pid, on) {
    if (on) {
      if (!d.candidates.includes(pid)) d.candidates.push(pid);
    } else {
      const spot = where(pid);
      if (spot && !await showConfirm(`${app.roster[pid]?.name}님은 ${d.teams[spot.t].name}에 배정되어 있습니다. 팀에서도 뺄까요?`)) { screen.redraw(); return; }
      if (spot) d.teams[spot.t].slots[spot.s] = null;
      d.candidates = d.candidates.filter((id) => id !== pid);
      d.groups = d.groups.map((g) => ({ ...g, members: g.members.filter((id) => id !== pid) })).filter((g) => g.members.length >= 2);
      renameAuto(info());
    }
    change();
  }

  function bulk() {
    const box = h("textarea", { rows: "7", placeholder: "닉네임을 한 줄에 하나씩 (엑셀에서 복사해 붙여넣기)" });
    const result = h("div", {});
    let found = [];
    let unknown = [];
    const tierSelect = h("select", {}, h("option", { value: "" }, "미배정"), tiers().map((t) => h("option", { value: t.id }, t.name)));
    const check = () => {
      const index = new Map();
      for (const [pid, person] of Object.entries(app.roster)) {
        for (const name of [...(person.prev || []), person.name]) index.set(normalizeName(name), pid);
      }
      const lines = [...new Set(box.value.split(/[\n\t]/).map((line) => line.trim()).filter(Boolean))];
      found = [...new Set(lines.map((line) => index.get(normalizeName(line))).filter(Boolean))];
      unknown = lines.filter((line) => !index.has(normalizeName(line)));
      const inactive = found.filter((pid) => app.roster[pid].active === false);
      found = found.filter((pid) => app.roster[pid].active !== false);
      result.replaceChildren(...[
        h("p", {}, `✅ 선택할 인원 ${found.length}명`, h("small", {}, ` ${found.map((pid) => app.roster[pid].name).join(", ")}`)),
        inactive.length ? h("p", {}, `⏸ 비활성 ${inactive.length}명(제외): ${inactive.map((pid) => app.roster[pid].name).join(", ")}`) : null,
        unknown.length ? h("div", {}, h("p", {}, `❓ 명단에 없음 ${unknown.length}명: ${unknown.join(", ")}`), field("아래 티어로 새로 등록해서 선택", tierSelect)) : null
      ].filter(Boolean));
    };
    box.addEventListener("input", check);
    modal({ title: "닉네임 일괄 선택", body: [box, result], actions: [{ label: "선택에 추가", run: async () => {
      const changes = {};
      for (const name of unknown) changes[newId("p")] = { name: name.slice(0, 30), tier: tierSelect.value || null, uid: null, active: true, createdAt: Date.now() };
      if (unknown.length && !await run(() => store.saveRoster(changes))) return false;
      Object.assign(app.roster, changes);
      d.candidates = [...new Set([...d.candidates, ...found, ...Object.keys(changes)])];
      change();
      return true;
    } }] });
  }

  function stepPeople() {
    const people = info();
    const chosen = new Set(d.candidates);
    const active = Object.entries(app.roster).filter(([pid, p]) => p.active !== false || chosen.has(pid))
      .sort((a, b) => a[1].name.localeCompare(b[1].name, "ko"));
    const query = normalizeName(search);
    const matches = ([, p]) => !query || [p.name, ...(p.prev || [])].some((n) => normalizeName(n).includes(query));
    const columns = [...tiers().map((t) => ({ id: t.id, title: t.name, sub: `목표 ${t.goal} · 사망 −${t.death}` })), { id: null, title: "미배정", sub: "점수 직접 입력" }];

    const groups = columns.map((column) => {
      const all = active.filter(([, p]) => (tiers().some((t) => t.id === p.tier) ? p.tier : null) === column.id);
      const shown = all.filter(matches);
      if (!all.length && column.id === null) return null;
      const count = all.filter(([pid]) => chosen.has(pid)).length;
      return h("div", { class: "k-tier-box" },
        h("header", {}, h("b", {}, column.title), h("small", {}, column.sub), h("span", { class: "k-chip" }, `${count}/${all.length}`),
          button(count === all.length && all.length ? "모두 해제" : "모두 선택", () => {
            const ids = shown.map(([pid]) => pid);
            if (ids.every((pid) => chosen.has(pid))) {
              if (ids.some(where)) return toast("팀에 배정된 인원은 한 명씩 해제해 주세요.", "error");
              d.candidates = d.candidates.filter((pid) => !ids.includes(pid));
              d.groups = d.groups.filter((g) => g.members.every((pid) => d.candidates.includes(pid)));
            } else d.candidates = [...new Set([...d.candidates, ...ids])];
            change();
          }, "ghost small")),
        h("div", { class: "k-chips" }, shown.map(([pid, p]) => h("button", {
          type: "button", class: `k-person ${chosen.has(pid) ? "on" : ""}`, "aria-pressed": String(chosen.has(pid)),
          onclick: () => {
            if (!grouping) return toggle(pid, !chosen.has(pid));
            if (!chosen.has(pid)) return toast("먼저 참가자로 선택해 주세요.", "error");
            if (d.groups.some((g) => g.members.includes(pid))) return toast("이미 다른 묶음에 있습니다.", "error");
            if (grouping.has(pid)) grouping.delete(pid);
            else if (grouping.size < size()) grouping.add(pid);
            else toast(`한 묶음은 ${size()}명까지입니다.`, "error");
            screen.redraw();
          }
        }, grouping?.has(pid) ? "🔗 " : chosen.has(pid) ? "✓ " : "", p.name))));
    });

    const needPoints = d.candidates.filter((pid) => people[pid] && !people[pid].tierId);
    const point = (pid, key, label) => h("input", {
      type: "number", min: "0", inputmode: "numeric", placeholder: label, value: d.manual[pid]?.[key] ?? "", "data-keep": `${pid}-${key}`, "aria-label": `${people[pid].name} ${label}`,
      onchange: (e) => {
        const value = parseCount(e.target.value);
        d.manual[pid] = { ...d.manual[pid], [key]: Number.isNaN(value) ? null : value };
        change();
      }
    });

    return h("div", { class: "k-two" },
      h("section", { class: "panel" },
        h("div", { class: "k-row wrap" },
          h("input", { type: "search", class: "k-grow", placeholder: "닉네임 검색 (Enter: 선택)", value: search, "data-keep": "search",
            oninput: (e) => { search = e.target.value; screen.redraw(); },
            onkeydown: (e) => {
              if (e.key !== "Enter" || e.isComposing) return;
              // 검색칸은 다시 만들지 않고 계속 쓰므로, 명단은 누른 시점에 새로 읽는다.
              const key = normalizeName(search);
              const everyone = Object.entries(app.roster).filter(([, p]) => p.active !== false);
              const near = key ? everyone.filter(([, p]) => [p.name, ...(p.prev || [])].some((n) => normalizeName(n).includes(key))) : [];
              const exact = everyone.find(([, p]) => normalizeName(p.name) === key) || (near.length === 1 ? near[0] : null);
              if (!exact) return toast("정확히 일치하는 참가자가 없습니다.", "error");
              search = "";
              toggle(exact[0], true);
            } }),
          button("닉네임 붙여넣기", bulk, "ghost"),
          button("명단·티어 관리", () => app.go("roster"), "ghost")),
        active.length ? groups : h("p", { class: "k-empty" }, "참가자가 없습니다. ‘닉네임 붙여넣기’로 바로 등록할 수 있습니다.")),
      h("aside", { class: "panel" },
        h("h3", {}, `참가 ${d.candidates.length}명`),
        needPoints.length ? h("div", {}, h("h4", {}, "미배정 인원 점수"), needPoints.map((pid) => h("div", { class: "k-row k-points" },
          h("span", { class: "k-grow" }, people[pid].name), point(pid, "goal", "목표"), point(pid, "death", "사망")))) : null,
        h("h4", {}, "같은 팀 묶음"),
        d.groups.length ? d.groups.map((group, i) => h("div", { class: "k-row" },
          h("span", { class: "k-grow" }, `묶음 ${i + 1}: ${group.members.map((pid) => people[pid]?.name).join(", ")}`),
          button("해제", () => { d.groups = d.groups.filter((g) => g !== group); change(); }, "ghost small"))) : h("p", { class: "muted" }, "같이 해야 하는 사람이 있을 때만 사용합니다."),
        grouping
          ? h("div", { class: "k-row" }, h("span", { class: "k-grow" }, `왼쪽에서 선택: ${grouping.size}명`),
            button("묶기", () => {
              if (grouping.size < 2) return toast("2명 이상 골라 주세요.", "error");
              d.groups.push({ id: newId("g"), members: [...grouping] });
              grouping = null;
              change();
            }, "small"),
            button("취소", () => { grouping = null; screen.redraw(); }, "ghost small"))
          : button("+ 묶음 만들기", () => { grouping = new Set(); screen.redraw(); }, "ghost")));
  }

  /* ---------- ③ 팀 편성 ---------- */

  function classes(people) {
    const grouped = new Set(d.groups.flatMap((g) => g.members));
    const general = d.candidates.filter((pid) => !grouped.has(pid) && people[pid]).sort();
    const order = orderBySkill(general, people, tiers(), seededRandom(d.seed));
    return { order, classes: splitSlots(order, size()) };
  }

  function ensureTeams() {
    const need = Math.ceil(d.candidates.length / size());
    if (!d.teams.length && need) {
      d.teams = Array.from({ length: need }, emptyTeam);
      renameAuto(info());
    }
  }

  function place(pid, t, s) {
    const from = where(pid);
    const other = d.teams[t].slots[s];
    if (other === pid) { picked = null; return screen.redraw(); }
    d.teams[t].slots[s] = pid;
    d.teams[t].pins[s] = false;
    if (from) { d.teams[from.t].slots[from.s] = other; d.teams[from.t].pins[from.s] = false; }
    picked = null;
    renameAuto(info());
    change();
  }

  function autoFill(balance, relax = false) {
    const people = info();
    if (d.candidates.some((pid) => balance && people[pid].goal === null)) return toast("미배정 인원의 점수를 먼저 입력해 주세요.", "error");
    const { order } = classes(people);
    const pinned = order.concat(d.groups.flatMap((g) => g.members));
    const result = autoAssign({ mode: d.rules.mode, candidates: d.candidates, order: pinned, groups: d.groups, teams: d.teams, info: people, balance, relax });
    if (result.errors.length) {
      if (!relax && d.teams.some((t) => t.pins.some(Boolean))) {
        showConfirm(`${result.errors.join("\n")}\n\n고정을 유지한 채 자리 분류를 조정해서 편성할까요?`).then((ok) => { if (ok) autoFill(balance, true); });
        return;
      }
      return toast(result.errors[0], "error");
    }
    const teams = result.teams.map((item, i) => ({ ...(d.teams[i] || emptyTeam()), slots: item.slots, pins: item.pins }));
    const body = h("div", {},
      h("p", {}, `팀 목표 합계 차이 ${spreadOf(teams, people)}점`, result.moved ? ` · 고정 때문에 ${result.moved}명의 자리를 조정했습니다.` : ""),
      teams.map((team, i) => h("div", { class: "k-preview" },
        h("b", {}, `${i + 1}팀`),
        h("span", {}, team.slots.map((pid) => (pid ? `${people[pid].name}(${people[pid].tierName})` : "—")).join(" · ")),
        h("small", {}, `${team.slots.reduce((sum, pid) => sum + num(people[pid]?.goal), 0)}점`))));
    modal({
      title: balance ? "티어 균형 랜덤 결과" : "완전 랜덤 결과", body, wide: true,
      actions: [
        { label: "다시 뽑기", kind: "ghost", run: () => { setTimeout(() => autoFill(balance, relax), 0); return true; } },
        { label: "이대로 확정", run: () => { d.teams = teams; renameAuto(people); change(); return true; } }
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
    const preview = h("div", { class: "k-preview-box" });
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
        return h("p", {}, h("b", {}, d.teams[t].name), ` 목표 ${before.target} → ${after.target} · `, next.teams[t].slots.filter(Boolean).map((pid) => people[pid].name).join(", "));
      }));
    };
    first.addEventListener("change", update);
    second.addEventListener("change", update);
    update();
    modal({
      title: "경매 교체", wide: true,
      body: [h("p", { class: "muted" }, "실제 송금은 사이트 밖에서 합니다. 금액은 관리자만 볼 수 있고 점수에는 반영되지 않습니다."),
        field("선수 1", first), field("선수 2", second), field("지급하는 팀", payer), field("금액 (원)", amount), memo, preview],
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
    const close = modal({
      title: "경매 내역", wide: true,
      body: list.length ? list.map((r) => h("div", { class: `k-preview ${r.status === "cancelled" ? "muted" : ""}` },
        h("b", {}, `${r.amount.toLocaleString("ko-KR")}원`),
        h("span", {}, `${r.payer} → ${r.receiver} · ${r.a.name}(${r.a.teamName}) ↔ ${r.b.name}(${r.b.teamName}) ${r.memo}`),
        h("small", {}, `${dateText(r.at)} ${r.byName}${r.status === "cancelled" ? ` · 취소: ${r.cancelReason}` : ""}`),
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
    if (d.candidates.some((pid) => people[pid].goal === null)) return toast("미배정 인원의 점수를 먼저 입력해 주세요.", "error");
    const { order } = classes(people);
    const result = fillRemaining({ mode: d.rules.mode, candidates: d.candidates, order: order.concat(d.groups.flatMap((g) => g.members)), groups: d.groups, teams: d.teams, info: people });
    if (result.errors.length) return toast(result.errors[0], "error");
    d.teams = result.teams.map((item, i) => ({ ...(d.teams[i] || emptyTeam()), slots: item.slots, pins: item.pins }));
    picked = null;
    renameAuto(people);
    change();
  }

  async function rename(teamId) {
    const before = d.teams.find((t) => t.id === teamId);
    const name = await askText("팀 이름", "비워 두면 첫 번째 선수 이름으로 자동으로 정해집니다.", { required: false, value: before.custom ? before.name : "" });
    const team = d.teams.find((t) => t.id === teamId);
    if (name === null || !team) return;
    team.custom = Boolean(name);
    if (name) team.name = name.slice(0, 30);
    renameAuto(info());
    change();
  }

  let moreOpen = false;
  const pick = (pid) => { picked = picked === pid ? null : pid; screen.redraw(); };
  const tierClass = (person) => (person.tierId ? `k-t${person.tierOrder % 6}` : "k-tn");
  const tierMark = (person) => (person.tierId ? person.tierName.match(/^\d+/)?.[0] || person.tierName.slice(0, 1) : "?");

  function stepTeams() {
    const people = info();
    ensureTeams();
    const spots = new Map();
    d.teams.forEach((team, t) => team.slots.forEach((pid, s) => { if (pid) spots.set(pid, { t, s }); }));
    const chosen = d.candidates.filter((pid) => people[pid]);
    const left = chosen.filter((pid) => !spots.has(pid));
    const groupNo = new Map(d.groups.flatMap((group, i) => group.members.map((pid) => [pid, i + 1])));
    const query = normalizeName(find);
    const hit = (pid) => Boolean(query) && [people[pid].name, ...(app.roster[pid]?.prev || [])].some((name) => normalizeName(name).includes(query));
    const drag = (pid) => ({ draggable: "true", ondragstart: (e) => e.dataTransfer.setData("text/plain", pid) });

    const chip = (pid) => {
      const spot = spots.get(pid);
      return h("button", {
        type: "button", ...drag(pid),
        class: `k-chipname ${spot ? "used" : ""} ${picked === pid ? "picked" : ""} ${hit(pid) ? "hit" : ""}`,
        "aria-pressed": String(picked === pid),
        title: `${people[pid].name} · ${people[pid].tierName} · ${spot ? d.teams[spot.t].name : "아직 팀 없음"}`,
        onclick: () => pick(pid)
      }, h("span", {}, groupNo.has(pid) ? `🔗${groupNo.get(pid)} ` : "", people[pid].name), spot ? h("small", {}, `${spot.t + 1}팀`) : null);
    };

    // 명단은 티어별로 보여 주고, 랜덤 편성의 자리 후보는 따로 볼 수 있게 남긴다.
    const byName = (a, b) => people[a].name.localeCompare(people[b].name, "ko");
    const rows = poolBySlot
      ? [
        ...d.groups.map((group, i) => ({ label: `묶음 ${i + 1}`, cls: "k-tn", list: group.members.filter((pid) => people[pid]) })),
        ...classes(people).classes.map((list, i) => ({ label: `${i + 1}번 자리`, cls: "k-tn", list }))
      ]
      : [...tiers().map((tier, i) => ({ id: tier.id, label: tier.name, cls: `k-t${i % 6}` })), { id: null, label: "미배정", cls: "k-tn" }]
        .map((row) => ({ ...row, list: chosen.filter((pid) => people[pid].tierId === row.id).sort(byName) }));
    const view = (label, bySlot) => button(label, () => { poolBySlot = bySlot; screen.redraw(); }, poolBySlot === bySlot ? "small" : "ghost small", { "aria-pressed": String(poolBySlot === bySlot) });

    const pool = h("section", { class: "panel k-pool" },
      h("div", { class: "k-pool-head" }, h("b", {}, `참가 ${chosen.length}명`), view("티어별", false), view("자리별", true)),
      rows.filter((row) => row.list.length).map((row) => h("div", { class: "k-tier-row" },
        h("div", { class: "k-tier-label" }, h("b", { class: row.cls }, row.label), h("small", {}, `${row.list.length}명`),
          h("small", {}, `남음 ${row.list.filter((pid) => !spots.has(pid)).length}`)),
        h("div", { class: "k-tier-names" }, row.list.map(chip)))),
      poolBySlot ? button("동티어 순서 다시 섞기", () => { d.seed += 1; change(); }, "ghost small") : null);

    // 가장 흔한 티어 합과 다른 팀을 표시해 균형을 한눈에 보게 한다.
    const sums = d.teams.filter((team) => team.slots.every(Boolean)).map((team) => teamBase(snapshotPlayers(team, people), d.rules).goalSum);
    const times = (value) => sums.filter((sum) => sum === value).length;
    const usual = sums.length ? [...sums].sort((a, b) => times(b) - times(a) || a - b)[0] : null;

    const cards = d.teams.map((team, t) => {
      const base = teamBase(snapshotPlayers(team, people), d.rules);
      const count = team.slots.filter(Boolean).length;
      const bad = team.slots.some((pid) => pid && (people[pid].goal === null || people[pid].death === null)) || (count && base.base <= 0);
      const level = count === size() && base.goalSum !== usual ? (base.goalSum > usual ? "high" : "low") : "";
      return h("section", { class: `k-team-card ${bad ? "bad" : level}` },
        h("header", { title: `티어 합 ${base.goalSum} · 기준 ${base.base}${base.extra ? ` (보정 +${base.extra})` : ""} · 목표 ${base.target}` },
          team.name === `${t + 1}팀` ? null : h("i", {}, t + 1),
          h("button", { type: "button", class: "k-team-title", title: "팀 이름 바꾸기", onclick: () => rename(team.id) }, team.name),
          h("b", {}, `${level === "high" ? "▲" : level === "low" ? "▼" : ""}${base.goalSum}`),
          !count && d.teams.length > 1 ? button("✕", () => { d.teams.splice(t, 1); renameAuto(info()); change(); }, "ghost small", { title: "빈 팀 삭제", "aria-label": `${t + 1}번 팀 삭제` }) : null),
        team.slots.map((pid, s) => h("button", {
          type: "button",
          class: `k-slot ${pid ? "" : "empty"} ${pid && picked === pid ? "picked" : ""} ${picked && !pid ? "drop" : ""} ${pid && hit(pid) ? "hit" : ""}`,
          "aria-label": `${t + 1}번 팀 ${s + 1}번 자리 ${pid ? people[pid].name : "비어 있음"}${team.pins[s] ? " (고정)" : ""}`,
          ...(pid ? { ...drag(pid), title: `${people[pid].name} · ${people[pid].tierName}` } : {}),
          ondragover: (e) => e.preventDefault(),
          ondrop: (e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (d.candidates.includes(id)) place(id, t, s); },
          onclick: () => {
            if (picked) return place(picked, t, s);
            if (pid) pick(pid);
          }
        }, pid ? [h("i", { class: tierClass(people[pid]) }, tierMark(people[pid])), h("span", {}, people[pid].name), team.pins[s] ? "📌" : null] : h("em", {}, "빈 자리"))));
    });

    const who = picked ? people[picked] : null;
    const spot = who ? spots.get(picked) : null;
    const pickBar = h("div", { class: `k-pick ${who ? "on" : ""}` }, who
      ? [
        h("span", {}, h("b", {}, who.name), ` · ${who.tierName} ${who.goal ?? "?"}점 · 사망 −${who.death ?? "?"} · ${spot ? d.teams[spot.t].name : "아직 팀 없음"}`),
        h("small", {}, spot ? "옮길 자리를 누르세요" : "넣을 자리를 누르세요"),
        spot ? button(d.teams[spot.t].pins[spot.s] ? "📌 고정 풀기" : "📌 자리 고정", () => { d.teams[spot.t].pins[spot.s] = !d.teams[spot.t].pins[spot.s]; change(); },
          "ghost small", { title: "랜덤 편성에서 이 자리를 그대로 둡니다", "aria-pressed": String(Boolean(d.teams[spot.t].pins[spot.s])) }) : null,
        spot ? button("팀에서 빼기", () => { d.teams[spot.t].slots[spot.s] = null; d.teams[spot.t].pins[spot.s] = false; picked = null; renameAuto(info()); change(); }, "ghost small out") : null,
        button("선택 해제", () => pick(picked), "ghost small")
      ]
      : h("span", { class: "muted" }, `이름을 누른 뒤 팀 자리를 누르면 들어가고, 사람이 있으면 서로 바뀝니다. 팀 오른쪽은 티어 점수 합이며${usual === null ? " 다른 팀보다" : ` 기준 ${usual}점보다`} 높으면 ▲, 낮으면 ▼입니다.`));

    const full = d.teams.filter((team) => team.slots.every(Boolean)).map((team) => teamBase(snapshotPlayers(team, people), d.rules).goalSum);
    const range = full.length ? (Math.min(...full) === Math.max(...full) ? `${full[0]}` : `${Math.min(...full)}~${Math.max(...full)}`) : "—";

    // 휴대폰에서는 이름을 누르면 팀 목록이 아래에서 올라와, 위아래로 오가지 않고 넣는다.
    const takeOut = () => { d.teams[spot.t].slots[spot.s] = null; d.teams[spot.t].pins[spot.s] = false; picked = null; renameAuto(info()); change(); };
    const drawer = who ? h("div", { class: "k-drawer", role: "dialog", "aria-label": `${who.name} 팀 고르기` },
      h("header", {},
        h("b", {}, who.name),
        h("small", {}, `${who.tierName} · ${spot ? d.teams[spot.t].name : "아직 팀 없음"}`),
        spot ? button("빼기", takeOut, "ghost small out") : null,
        button("닫기", () => pick(picked), "ghost small")),
      d.teams.map((team, t) => h("div", { class: "k-drawer-team" },
        h("span", {}, h("b", {}, `${t + 1}팀`), h("small", {}, `${teamBase(snapshotPlayers(team, people), d.rules).goalSum}점`)),
        team.slots.map((pid, s) => button(pid ? people[pid].name : "＋ 빈 자리", () => place(picked, t, s), pid === picked ? "on small" : pid ? "ghost small" : "small"))))) : null;

    return h("div", { class: who ? "k-has-drawer" : "" },
      h("div", { class: "k-toolbar k-team-bar" },
        h("h2", {}, `${d.title || "팀짜기"} · ${MODE_LABEL[d.rules.mode]}`),
        h("span", { class: "k-chip" }, `참가 ${chosen.length}명`),
        h("span", { class: `k-chip ${left.length ? "warn" : "good"}` }, `남은 사람 ${left.length}명`),
        h("span", { class: "k-chip", title: "가득 찬 팀의 티어 점수 합" }, `팀 점수 ${range}`),
        h("span", { class: "k-grow" }),
        h("input", { type: "search", class: "k-find", placeholder: "이름 찾기", "aria-label": "이름 찾기", value: find, "data-keep": "find",
          oninput: (e) => { find = e.target.value; screen.redraw(); } }),
        button("남은 사람 자동 배정", fillLeft, "", { disabled: !left.length }),
        button("확인하고 시작", () => goStep(4), "ghost")),
      h("details", { class: "k-more", open: moreOpen ? "" : null, ontoggle: (e) => { moreOpen = e.target.open; } },
        h("summary", {}, "랜덤·경매·팀 추가"),
        h("div", { class: "k-toolbar" },
          button("⚖ 티어 균형 랜덤", () => autoFill(true), "ghost"),
          button("🎲 완전 랜덤", () => autoFill(false), "ghost"),
          button("💰 경매 교체", auction, "ghost"),
          button("경매 내역", auctionHistory, "ghost"),
          button("+ 팀", () => { d.teams.push(emptyTeam()); renameAuto(info()); change(); }, "ghost"),
          button("전부 비우기", () => { d.teams.forEach((team) => team.slots.forEach((_, s) => { if (!team.pins[s]) team.slots[s] = null; })); picked = null; renameAuto(info()); change(); }, "ghost"))),
      h("div", { class: "k-builder" }, pool, h("div", { class: "k-board" }, pickBar, h("div", { class: "k-team-grid" }, cards))),
      drawer);
  }

  /* ---------- ④ 확인·시작 ---------- */

  function check(people) {
    const errors = [];
    const warnings = [];
    const used = d.teams.filter((team) => team.slots.some(Boolean));
    if (!d.title) errors.push("회차 이름을 입력해 주세요.");
    if (!used.length) errors.push("선수가 배정된 팀이 없습니다.");
    const names = used.map((t) => normalizeName(t.name));
    if (new Set(names).size !== names.length) errors.push("팀 이름이 겹칩니다.");
    for (const team of used) {
      const players = snapshotPlayers(team, people);
      if (team.slots.some((pid) => pid && (people[pid].goal === null || people[pid].death === null))) errors.push(`${team.name}: 미배정 인원의 목표·사망 점수가 없습니다.`);
      else if (teamBase(players, d.rules).base <= 0) errors.push(`${team.name}: 팀 기준 점수가 0점입니다. 티어 점수나 최소 점수를 정해 주세요.`);
      if (team.slots.some((pid) => pid && people[pid].missing)) errors.push(`${team.name}: 명단에서 삭제된 참가자가 있습니다.`);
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

  function stepStart() {
    const people = info();
    const { errors, warnings, used } = check(people);
    const start = async () => {
      if (!await showConfirm(`${used.length}팀으로 시작합니다.\n시작한 뒤에는 팀 구성과 로테이션을 바꿀 수 없습니다.${warnings.length ? `\n\n${warnings.join("\n")}` : ""}`, { title: "경기를 시작할까요?", confirmText: "시작" })) return;
      await chain;
      const teams = used.map((team) => ({ id: team.id, name: team.name, players: snapshotPlayers(team, people) }));
      if (await run(() => store.startMatch(matchId, teams, app.roster, d.rev), "경기를 시작했습니다.")) app.go("home");
    };
    return h("section", { class: "panel" },
      h("h3", {}, d.title || "(이름 없음)"),
      h("p", { class: "muted" }, rulesSummary(d.rules)),
      h("div", { class: "k-scroll" }, h("table", { class: "k-table" },
        h("thead", {}, h("tr", {}, ["팀", "선수", "합계", "기준", "보정", "목표"].map((x) => h("th", {}, x)))),
        h("tbody", {}, used.map((team) => {
          const base = teamBase(snapshotPlayers(team, people), d.rules);
          return h("tr", {}, h("td", { class: "name" }, team.name), h("td", {}, team.slots.filter(Boolean).map((pid) => people[pid].name).join(" · ")),
            [base.goalSum, base.base, base.extra, base.target].map((v) => h("td", { class: "num" }, v)));
        })))),
      errors.map((e) => h("div", { class: "k-notice bad" }, e)),
      warnings.map((w) => h("div", { class: "k-notice warn" }, w)),
      button("▶ 경기 시작", start, "primary big", { disabled: errors.length > 0 }));
  }

  /* ---------- 화면 ---------- */

  function goStep(next) {
    step = Math.min(4, Math.max(1, next));
    sessionStorage.setItem(`killStep:${matchId}`, step);
    picked = null;
    grouping = null;
    screen.redraw();
    window.scrollTo(0, 0);
  }

  function render() {
    load();
    const match = app.match(matchId);
    if (!app.isManager) return h("p", { class: "k-empty" }, "관리자만 볼 수 있습니다.");
    if (!match || !d) return h("p", { class: "k-empty" }, app.ready ? "회차를 찾을 수 없습니다." : "불러오는 중입니다…");
    if (match.status !== "draft") return h("div", { class: "panel" }, h("p", {}, "이미 시작한 회차입니다."), button("홈으로", () => app.go("home")));
    // 팀 편성만 화면을 넓게 쓰고, 나머지 단계는 목록 화면 폭에 맞춘다.
    root.classList.toggle("k-narrow", step !== 3);
    return [
      h("ol", { class: "k-steps" }, STEPS.map((label, i) => h("li", { class: step === i + 1 ? "on" : step > i + 1 ? "done" : "" },
        h("button", { type: "button", onclick: () => goStep(i + 1) }, h("i", {}, i + 1), label)))),
      [stepRules, stepPeople, stepTeams, stepStart][step - 1](),
      h("div", { class: "k-foot" },
        button("회차 삭제", async () => {
          if (await showConfirm("준비 중인 회차를 삭제합니다.", { danger: true, confirmText: "삭제" })) {
            await chain;
            if (await run(() => store.deleteMatch(matchId, "준비 취소"), "삭제했습니다.")) app.go("home");
          }
        }, "ghost"),
        h("span", { class: "k-grow muted" }, "바꾸는 즉시 자동 저장됩니다."),
        step > 1 ? button("‹ 이전", () => goStep(step - 1), "ghost") : null,
        step < 4 ? button(`다음: ${STEPS[step]} ›`, () => goStep(step + 1), "primary") : null)
    ];
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
