// 티어별 명단 (관리자): 채널 사용자에게 티어를 정한다. 여러 명 이동, 붙여넣어 티어 정하기, 계정 연결

import * as store from "./store.js";
import { newId, normalizeName, num, parseCount } from "./calc.js";
import { channelPlayers, ensureEntries, linkNotice, pendingUids } from "./players.js";
import { button, field, h, liveView, modal, run, showConfirm, toast } from "./ui.js";

export function rosterView(app, root) {
  let search = "";
  let showInactive = false;
  let bulkText = ""; // 다시 그려도 입력하던 명단이 남도록 둔다.
  let bulkTier = "";
  const selected = new Set();

  const tiers = () => app.settings.tiers;
  const tierOf = (person) => (tiers().some((t) => t.id === person.tier) ? person.tier : null);
  const tierName = (id) => tiers().find((t) => t.id === id)?.name || "미배정";

  const findByName = (name) => Object.entries(app.roster).find(([, p]) => [p.name, ...(p.prev || [])].some((n) => normalizeName(n) === normalizeName(name)));

  // 명단에 아직 없는 채널 사용자(키가 u:로 시작)는 먼저 명단에 올린다.
  async function resolve(keys) {
    const fresh = channelPlayers(app).filter((p) => !p.pid && keys.includes(p.key));
    const created = fresh.length ? await ensureEntries(app, fresh) : [];
    return created && keys.filter((key) => !key.startsWith("u:")).concat(created);
  }

  async function move(keys, tier, revive = false) {
    const ids = await resolve(keys);
    if (!ids) return false;
    const changes = {};
    for (const pid of ids) changes[pid] = revive ? { tier, active: true } : { tier };
    if (!await run(() => store.saveRoster(changes), `${ids.length}명을 ${tierName(tier)}(으)로 옮겼습니다.`)) return false;
    store.log("티어 변경", `${ids.map((pid) => app.roster[pid]?.name).join(", ")} → ${tierName(tier)}`);
    selected.clear();
    screen.redraw();
    return true;
  }

  // 티어가 없는 사람의 개별 점수(목표·사망 감점). 비우면 지운다. 티어를 정하면 티어 점수가 우선한다.
  async function savePoints(item, key, input) {
    const value = parseCount(input.value);
    const saved = () => app.roster[item.key]?.[key] ?? null;
    if (Number.isNaN(value)) { toast("0 이상의 숫자를 입력해 주세요.", "error"); input.value = saved() ?? ""; return; }
    let pid = item.key;
    if (pid.startsWith("u:")) pid = channelPlayers(app).find((p) => p.uid === item.uid)?.pid || (await resolve([item.key]))?.[0];
    if (!pid) { input.value = ""; return; }
    if ((app.roster[pid]?.[key] ?? null) === value) return;
    if (!await run(() => store.saveRoster({ [pid]: { [key]: value } }))) { input.value = app.roster[pid]?.[key] ?? ""; return; }
    app.roster[pid] = { ...app.roster[pid], [key]: value };
    store.log("개별 점수 변경", `${app.roster[pid].name} ${key === "goal" ? "목표" : "사망"} ${value ?? "없음"}`);
  }

  // 붙여넣은 이름 가운데 채널 사용자(또는 이미 명단에 있는 사람)만 그 티어로 옮긴다.
  async function assignByName(names, tier, done) {
    const index = new Map();
    for (const p of channelPlayers(app)) for (const n of [p.account, ...p.prev, p.name]) index.set(normalizeName(n), p.key);
    for (const [pid, person] of Object.entries(app.roster)) for (const n of [...(person.prev || []), person.name]) index.set(normalizeName(n), pid);
    const lines = [...new Set(names.map((x) => x.trim()).filter(Boolean))];
    const keys = [...new Set(lines.map((line) => index.get(normalizeName(line))).filter(Boolean))];
    const missing = lines.filter((line) => !index.has(normalizeName(line)));
    if (keys.length && !await move(keys, tier, true)) return;
    if (missing.length) toast(`채널 사용자가 아니라 빠진 ${missing.length}명: ${missing.join(", ")}`, "error");
    done?.();
  }
  async function edit(pid) {
    const person = app.roster[pid];
    const members = app.members || await run(() => store.listMembers());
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
      title: "참가자 정보", wide: true,
      body: [
        h("div", { class: "k-two-pane even" },
          field("닉네임", name, person.prev?.length ? `이전 닉네임: ${person.prev.join(", ")}` : null),
          field("티어", tier)),
        field("채널 사용자 계정", account, "계정이 연결되어 있어야 경기에 참가하고, 자기 팀 시트를 입력할 수 있습니다."),
        h("label", { class: "k-check" }, active, h("span", {}, "활성 (새 회차에서 선택 가능)")),
        h("div", { class: "k-danger-zone" },
          h("p", {}, used ? "경기 기록이 있어 삭제 대신 비활성화만 할 수 있습니다." : "명단에서 지우면 되돌릴 수 없습니다."),
          used ? null : button("참가자 삭제", async () => {
            if (!await showConfirm(`${person.name}님을 명단에서 삭제할까요?`, { danger: true, confirmText: "삭제" })) return;
            if (await run(() => store.saveRoster({ [pid]: null }), "삭제했습니다.")) close();
          }, "danger small"))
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
    const draw = () => host.replaceChildren(
      h("div", { class: "k-tier-edit head" }, ["티어 이름", "목표 점수", "사망 감점", "순서 · 삭제"].map((x) => h("span", {}, x))),
      ...list.map((tier, i) => h("div", { class: "k-tier-edit" },
        h("input", { value: tier.name, maxlength: "12", placeholder: "이름", "aria-label": "티어 이름", oninput: (e) => { tier.name = e.target.value; } }),
        h("input", { type: "number", min: "0", value: tier.goal, "aria-label": "목표 점수", oninput: (e) => { tier.goal = parseCount(e.target.value); } }),
        h("input", { type: "number", min: "0", value: tier.death, "aria-label": "사망 감점", oninput: (e) => { tier.death = parseCount(e.target.value); } }),
        h("span", {},
          button("↑", () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; draw(); }, "ghost small", { disabled: i === 0, title: "위로" }),
          button("↓", () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; draw(); }, "ghost small", { disabled: i === list.length - 1, title: "아래로" }),
          button("✕", () => { list = list.filter((item) => item !== tier); draw(); }, "ghost small", { title: "삭제" })))));
    draw();
    modal({
      title: "티어 설정", wide: true,
      sub: "삭제한 티어의 참가자는 미배정이 됩니다.",
      body: [host, button("+ 티어 추가", () => { list.push({ id: newId("r"), name: `${list.length}티어`, goal: 0, death: 0 }); draw(); }, "ghost")],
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
    app.watchMembers();
    const query = normalizeName(search);
    const players = channelPlayers(app);
    const linked = new Set(players.filter((p) => p.pid).map((p) => p.pid));
    const pending = app.members ? pendingUids(app) : new Set();
    // 명단 항목과, 아직 명단에 없는 채널 사용자를 함께 보여 준다.
    const entries = [
      ...Object.entries(app.roster).filter(([, p]) => showInactive || p.active !== false)
        .map(([pid, p]) => ({ key: pid, name: p.name, prev: p.prev || [], tier: tierOf(p), off: p.active === false, member: !app.members || linked.has(pid) })),
      ...players.filter((p) => !p.pid && !pending.has(p.uid)).map((p) => ({ key: p.key, uid: p.uid, name: p.name, prev: [], tier: null, off: false, member: true }))
    ].sort((a, b) => a.name.localeCompare(b.name, "ko"));
    const columns = [...tiers().map((t) => ({ ...t })), { id: null, name: "미배정" }];
    for (const key of [...selected]) if (!entries.some((item) => item.key === key)) selected.delete(key);

    // 티어가 없는 사람 밑에 놓는 개별 점수 칸.
    const scoreRow = (item) => {
      const person = app.roster[item.key];
      const box = (key, label, aria) => h("label", {}, h("span", {}, label),
        h("input", { type: "number", min: "0", inputmode: "numeric", value: person?.[key] ?? "", "aria-label": `${item.name} ${aria}`, "data-keep": `pts-${item.key}-${key}`,
          onchange: (e) => savePoints(item, key, e.target) }));
      return h("div", { class: "k-score" }, box("goal", "목표", "목표 점수"), box("death", "사망 −", "사망 감점"));
    };

    const strangers = entries.filter((item) => !item.member && !item.off).length;
    const addBulk = () => {
      const names = bulkText.split(/[\r\n\t]+/).filter((x) => x.trim());
      if (!names.length) return toast("닉네임을 붙여넣어 주세요.", "error");
      assignByName(names, tiers().some((t) => t.id === bulkTier) ? bulkTier : null, () => { bulkText = ""; screen.redraw(); });
    };
    const tierPick = h("select", { "aria-label": "정할 티어", onchange: (e) => { bulkTier = e.target.value; } },
      h("option", { value: "" }, "미배정"), tiers().map((t) => h("option", { value: t.id }, t.name)));
    tierPick.value = bulkTier;
    // 왼쪽은 티어별 칸, 오른쪽은 인원 요약과 한 번에 티어 정하기.
    const side = h("aside", { class: "k-live-side" },
      h("section", { class: "panel" },
        h("div", { class: "k-headcount" },
          h("div", {}, h("small", {}, "채널 사용자"), h("b", {}, app.members ? `${players.length}명` : "…")),
          h("div", {}, h("small", {}, "계정 없는 명단"), h("b", {}, `${strangers}명`))),
        linkNotice(app, () => screen.redraw()),
        button("⚙ 티어 설정", editTiers, "wide")),
      h("section", { class: "panel k-bulk" },
        h("h3", {}, "이름 붙여넣어 티어 정하기"),
        h("textarea", { rows: "8", placeholder: "닉네임을 한 줄에 하나씩\n(엑셀에서 복사해 붙여넣기)", value: bulkText, "data-keep": "roster-bulk", "aria-label": "여러 닉네임 입력",
          oninput: (e) => { bulkText = e.target.value; } }),
        h("label", { class: "k-field" }, h("span", {}, "정할 티어"), tierPick),
        button("티어 정하기", addBulk, "wide")));

    const main = [
      h("div", { class: "k-toolbar" },
        h("input", { type: "search", class: "k-grow", placeholder: "닉네임·이전 닉네임 검색", value: search, "data-keep": "roster-search", oninput: (e) => { search = e.target.value; screen.redraw(); } }),
        h("label", { class: "k-check inline" }, h("input", { type: "checkbox", checked: showInactive, onchange: (e) => { showInactive = e.target.checked; screen.redraw(); } }), h("span", {}, "비활성 보기"))),
      tiers().length ? null : h("div", { class: "k-notice warn" }, "먼저 ‘티어 설정’에서 티어를 만들어 주세요."),
      selected.size ? h("div", { class: "k-selectbar" },
        h("b", {}, `${selected.size}명 선택`), h("span", {}, "→ 옮기기:"),
        columns.map((c) => button(c.name, () => move([...selected], c.id), "small")),
        button("선택 해제", () => { selected.clear(); screen.redraw(); }, "ghost small")) : null,
      h("div", { class: "k-columns" }, columns.map((column, index) => {
        const all = entries.filter((item) => item.tier === column.id);
        const shown = all.filter((item) => !query || [item.name, ...item.prev].some((n) => normalizeName(n).includes(query)));
        return h("section", { class: `k-column ${column.id ? `c${index % 6}` : "cn"}`,
          ondragover: (e) => e.preventDefault(),
          ondrop: (e) => {
            e.preventDefault();
            const key = e.dataTransfer.getData("text/plain");
            if (entries.some((item) => item.key === key)) move(selected.has(key) ? [...selected] : [key], column.id);
          } },
          h("header", {}, h("b", {}, column.name), h("span", { class: "k-chip" }, `${all.length}명`),
            h("small", {}, column.id ? `목표 ${num(column.goal)} · 사망 −${num(column.death)}` : "개별 점수")),
          h("div", { class: "k-names" }, shown.map((item) => {
            const name = h("div", { class: `k-name ${selected.has(item.key) ? "on" : ""} ${item.off ? "off" : ""} ${item.member ? "" : "nolink"}`, draggable: "true",
              ondragstart: (e) => e.dataTransfer.setData("text/plain", item.key) },
              h("button", { type: "button", class: "pick", "aria-pressed": String(selected.has(item.key)), onclick: () => { if (selected.has(item.key)) selected.delete(item.key); else selected.add(item.key); screen.redraw(); } },
                item.name, item.member ? null : h("small", {}, " 계정 없음")),
              h("button", { type: "button", class: "edit", "aria-label": `${item.name} 정보 수정`, onclick: async () => { const ids = await resolve([item.key]); if (ids) edit(ids[0]); } }, "✎"));
            return column.id ? name : h("div", { class: "k-name-box" }, name, scoreRow(item));
          })));
      }))
    ];
    return h("div", { class: "k-live k-roster-view" }, h("div", { class: "k-live-main" }, main), side);
  }
  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
