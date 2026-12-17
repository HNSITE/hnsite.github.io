// 티어별 명단 (관리자): 티어 열마다 Enter·붙여넣기 등록, 여러 명 이동, 계정 연결

import * as store from "./store.js";
import { newId, normalizeName, num, parseCount } from "./calc.js";
import { button, field, h, liveView, modal, run, showConfirm, toast } from "./ui.js";

export function rosterView(app, root) {
  let search = "";
  let showInactive = false;
  const selected = new Set();
  let members = null;

  const tiers = () => app.settings.tiers;
  const tierOf = (person) => (tiers().some((t) => t.id === person.tier) ? person.tier : null);
  const tierName = (id) => tiers().find((t) => t.id === id)?.name || "미배정";

  const findByName = (name) => Object.entries(app.roster).find(([, p]) => [p.name, ...(p.prev || [])].some((n) => normalizeName(n) === normalizeName(name)));

  async function move(ids, tier) {
    const changes = {};
    for (const pid of ids) changes[pid] = { tier };
    if (await run(() => store.saveRoster(changes), `${ids.length}명을 ${tierName(tier)}(으)로 옮겼습니다.`)) {
      store.log("티어 변경", `${ids.map((pid) => app.roster[pid]?.name).join(", ")} → ${tierName(tier)}`);
      selected.clear();
      screen.redraw();
    }
  }

  // 여러 이름을 한 티어에 등록한다. 겹치는 이름은 미리 보여 주고 확정한 것만 저장한다.
  async function add(names, tier) {
    const fresh = [];
    const moving = [];
    const same = [];
    const revive = [];
    const seen = new Set();
    for (const raw of names) {
      const name = raw.trim().slice(0, 30);
      const key = normalizeName(name);
      if (!name || seen.has(key)) continue;
      seen.add(key);
      const hit = findByName(name);
      if (!hit) fresh.push(name);
      else if (hit[1].active === false) revive.push(hit);
      else if (tierOf(hit[1]) === tier) same.push(hit[1].name);
      else moving.push(hit);
    }
    const apply = async () => {
      const changes = {};
      for (const name of fresh) changes[newId("p")] = { name, tier, uid: null, active: true, createdAt: Date.now() };
      for (const [pid] of moving) changes[pid] = { tier };
      for (const [pid] of revive) changes[pid] = { tier, active: true };
      if (!Object.keys(changes).length) return true;
      return Boolean(await run(() => store.saveRoster(changes), `${tierName(tier)}: 신규 ${fresh.length} · 이동 ${moving.length + revive.length}`));
    };
    if (!moving.length && !revive.length && names.length === 1) {
      if (same.length) return toast(`${same[0]}님은 이미 ${tierName(tier)}에 있습니다.`, "error");
      return apply();
    }
    modal({
      title: `${tierName(tier)}에 등록`,
      body: [
        h("p", {}, `새로 등록 ${fresh.length}명: ${fresh.join(", ") || "없음"}`),
        moving.length ? h("p", {}, `티어 이동 ${moving.length}명: ${moving.map(([, p]) => `${p.name}(${tierName(tierOf(p))} → ${tierName(tier)})`).join(", ")}`) : null,
        revive.length ? h("p", {}, `비활성에서 복귀 ${revive.length}명: ${revive.map(([, p]) => p.name).join(", ")}`) : null,
        same.length ? h("p", { class: "muted" }, `이미 등록 ${same.length}명: ${same.join(", ")}`) : null
      ],
      actions: [{ label: "저장", run: apply }]
    });
  }

  async function edit(pid) {
    const person = app.roster[pid];
    if (!members) members = await run(() => store.listMembers());
    const list = Array.isArray(members) ? [...members] : [];
    if (!list.some((m) => m.uid === app.uid)) list.push({ uid: app.uid, name: `${app.userName} (나)` });
    const linked = new Map(Object.entries(app.roster).filter(([id, p]) => p.uid && id !== pid).map(([, p]) => [p.uid, p.name]));
    const name = h("input", { value: person.name, maxlength: "30" });
    const tier = h("select", {}, h("option", { value: "" }, "미배정"), tiers().map((t) => h("option", { value: t.id }, t.name)));
    tier.value = tierOf(person) || "";
    const account = h("select", {}, h("option", { value: "" }, "연결 안 함"),
      list.map((m) => h("option", { value: m.uid, disabled: linked.has(m.uid) }, `${m.name || m.uid}${linked.has(m.uid) ? ` — ${linked.get(m.uid)}에 연결됨` : ""}`)));
    account.value = person.uid || "";
    const active = h("input", { type: "checkbox", checked: person.active !== false });
    const used = app.matches.some((m) => m.candidates?.includes(pid) || m.result?.teams.some((t) => t.players.some((p) => p.pid === pid))) || app.activePids().has(pid);
    const close = modal({
      title: "참가자 정보",
      body: [
        field("닉네임", name, person.prev?.length ? `이전 닉네임: ${person.prev.join(", ")}` : null),
        field("티어", tier),
        field("로그인 계정 연결", account, "연결하면 그 계정이 자기 팀 시트를 입력할 수 있습니다."),
        h("label", { class: "k-check" }, active, h("span", {}, "활성 (새 회차에서 선택 가능)")),
        used ? h("p", { class: "muted" }, "경기 기록이 있어 삭제 대신 비활성화만 할 수 있습니다.")
          : button("참가자 삭제", async () => {
            if (!await showConfirm(`${person.name}님을 명단에서 삭제할까요?`, { danger: true, confirmText: "삭제" })) return;
            if (await run(() => store.saveRoster({ [pid]: null }), "삭제했습니다.")) close();
          }, "danger small")
      ],
      actions: [{ label: "저장", run: async () => {
        const next = name.value.trim();
        if (!next) { toast("닉네임을 입력해 주세요.", "error"); return false; }
        const hit = findByName(next);
        if (hit && hit[0] !== pid && normalizeName(hit[1].name) === normalizeName(next)) { toast("같은 닉네임이 이미 있습니다.", "error"); return false; }
        const uid = account.value || null;
        const change = { tier: tier.value || null, uid, active: active.checked };
        if (next !== person.name) { change.name = next; change.prev = [...(person.prev || []), person.name].slice(-10); }
        if (!await run(() => store.saveRoster({ [pid]: change }), "저장했습니다.")) return false;
        if ((person.uid || null) !== uid) {
          store.log("계정 연결 변경", next);
          const mid = app.state.activeMatchId;
          if (mid && app.teams(mid)) await run(() => store.syncAccess(mid, app.teams(mid), { ...app.roster, [pid]: { ...person, ...change } }));
        }
        return true;
      } }]
    });
  }

  function editTiers() {
    let list = tiers().map((t) => ({ ...t }));
    const host = h("div", {});
    const draw = () => host.replaceChildren(...list.map((tier, i) => h("div", { class: "k-row k-tier-edit" },
      h("input", { class: "k-grow", value: tier.name, maxlength: "12", placeholder: "이름", "aria-label": "티어 이름", oninput: (e) => { tier.name = e.target.value; } }),
      h("label", {}, "목표", h("input", { type: "number", min: "0", value: tier.goal, oninput: (e) => { tier.goal = parseCount(e.target.value); } })),
      h("label", {}, "사망 −", h("input", { type: "number", min: "0", value: tier.death, oninput: (e) => { tier.death = parseCount(e.target.value); } })),
      button("↑", () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); }, "ghost small", { disabled: i === 0, title: "위로" }),
      button("↓", () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); }, "ghost small", { disabled: i === list.length - 1, title: "아래로" }),
      button("✕", () => { list = list.filter((item) => item !== tier); draw(); }, "ghost small", { title: "삭제" }))));
    draw();
    modal({
      title: "티어 설정", wide: true,
      body: [h("p", { class: "muted" }, "위에 있을수록 상위 티어입니다. 삭제한 티어의 참가자는 미배정이 됩니다. 진행 중인 회차에는 영향이 없습니다."),
        host, button("+ 티어 추가", () => { list.push({ id: newId("r"), name: `${list.length}티어`, goal: 0, death: 0 }); draw(); }, "ghost")],
      actions: [{ label: "저장", run: async () => {
        for (const tier of list) {
          tier.name = String(tier.name).trim();
          if (!tier.name || !Number.isFinite(tier.goal) || !Number.isFinite(tier.death)) { toast("티어 이름과 0 이상의 점수를 입력해 주세요.", "error"); return false; }
        }
        const ok = await run(() => store.saveSettings({ tiers: list }), "저장했습니다.");
        if (ok) store.log("티어 설정 변경", list.map((t) => `${t.name}(${t.goal}/${t.death})`).join(", "));
        return Boolean(ok);
      } }]
    });
  }

  function render() {
    if (!app.isManager) return h("p", { class: "k-empty" }, "관리자만 볼 수 있습니다.");
    const query = normalizeName(search);
    const entries = Object.entries(app.roster).filter(([, p]) => showInactive || p.active !== false)
      .sort((a, b) => a[1].name.localeCompare(b[1].name, "ko"));
    const columns = [...tiers().map((t) => ({ ...t })), { id: null, name: "미배정" }];
    for (const pid of [...selected]) if (!app.roster[pid]) selected.delete(pid);

    return [
      h("div", { class: "k-toolbar" },
        h("input", { type: "search", placeholder: "닉네임·이전 닉네임 검색", value: search, "data-keep": "roster-search", oninput: (e) => { search = e.target.value; screen.redraw(); } }),
        h("label", { class: "k-check inline" }, h("input", { type: "checkbox", checked: showInactive, onchange: (e) => { showInactive = e.target.checked; screen.redraw(); } }), h("span", {}, "비활성 보기")),
        h("span", { class: "k-grow" }),
        h("span", { class: "k-chip" }, `전체 ${entries.length}명 · 계정 연결 ${entries.filter(([, p]) => p.uid).length}`),
        button("⚙ 티어 설정", editTiers, "")),
      tiers().length ? null : h("div", { class: "k-notice warn" }, "먼저 ‘티어 설정’에서 티어를 만들어 주세요. 티어 없이도 미배정에 이름을 등록할 수 있습니다."),
      selected.size ? h("div", { class: "k-selectbar" },
        h("b", {}, `${selected.size}명 선택`), h("span", {}, "→ 옮기기:"),
        columns.map((c) => button(c.name, () => move([...selected], c.id), "small")),
        button("선택 해제", () => { selected.clear(); screen.redraw(); }, "ghost small")) : null,
      h("div", { class: "k-columns" }, columns.map((column) => {
        const all = entries.filter(([, p]) => tierOf(p) === column.id);
        const shown = all.filter(([, p]) => !query || [p.name, ...(p.prev || [])].some((n) => normalizeName(n).includes(query)));
        const key = column.id || "none";
        const input = h("textarea", { rows: "1", placeholder: "닉네임 입력 후 Enter", "data-keep": `add-${key}`, "aria-label": `${column.name} 닉네임 추가`,
          onkeydown: (e) => {
            if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
            e.preventDefault();
            const names = e.target.value.split(/[\n\t]/).filter((x) => x.trim());
            if (!names.length) return;
            e.target.value = "";
            add(names, column.id);
          },
          onpaste: (e) => {
            const text = e.clipboardData.getData("text/plain");
            if (!/[\n\t]/.test(text.trim())) return;
            e.preventDefault();
            add(text.split(/[\r\n\t]+/).filter((x) => x.trim()), column.id);
          } });
        return h("section", { class: "k-column",
          ondragover: (e) => e.preventDefault(),
          ondrop: (e) => {
            e.preventDefault();
            const pid = e.dataTransfer.getData("text/plain");
            if (app.roster[pid]) move(selected.has(pid) ? [...selected] : [pid], column.id);
          } },
          h("header", {}, h("b", {}, column.name), h("span", { class: "k-chip" }, `${all.length}명`),
            h("small", {}, column.id ? `목표 ${num(column.goal)} · 사망 −${num(column.death)}` : "회차에서 점수 입력")),
          h("div", { class: "k-names" }, shown.map(([pid, p]) => h("div", { class: `k-name ${selected.has(pid) ? "on" : ""} ${p.active === false ? "off" : ""}`, draggable: "true",
            ondragstart: (e) => e.dataTransfer.setData("text/plain", pid) },
            h("button", { type: "button", class: "pick", "aria-pressed": String(selected.has(pid)), onclick: () => { if (selected.has(pid)) selected.delete(pid); else selected.add(pid); screen.redraw(); } },
              p.name, p.uid ? h("span", { title: "계정 연결됨" }, " 🔗") : null),
            h("button", { type: "button", class: "edit", "aria-label": `${p.name} 정보 수정`, onclick: () => edit(pid) }, "✎")))),
          input);
      })),
      h("p", { class: "muted k-help" }, "이름을 눌러 여러 명을 고른 뒤 옮기거나, 끌어다 놓으세요. 엑셀에서 복사한 여러 줄을 붙여넣으면 한 번에 등록됩니다. ✎에서 계정을 연결합니다.")
    ];
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
