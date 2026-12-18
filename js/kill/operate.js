// 경기 운영(관리자): 규칙 변경, 팀 추가, 종료, 삭제, 활동 기록

import * as store from "./store.js";
import {
  GROUP_LABEL, TEAM_SIZE, autoTeamName, hasPartialInput, botExceedsKills, newId, normalizeName, num, parseCount, rankTeams, teamBase
} from "./calc.js";
import { boardPickers, copyAddress } from "./broadcast.js";
import { ruleList, rulesForm } from "./forms.js";
import { createNewMatch } from "./home.js";
import { channelPlayers, ensureEntries, pendingUids } from "./players.js";
import { askText, button, dateText, field, h, liveView, modal, rankTable, run, showConfirm, toast } from "./ui.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

export async function showLogs() {
  const logs = await run(() => store.listLogs());
  if (!logs) return;
  const list = logs === true ? [] : logs.slice(0, 200);
  const rows = h("tbody", {});
  // 많이 쌓여도 찾을 수 있게 사람·작업·내용으로 걸러 본다.
  const draw = (query = "") => {
    const q = normalizeName(query);
    rows.replaceChildren(...list.filter((item) => !q || [item.actorName, item.action, item.detail].some((x) => normalizeName(x || "").includes(q)))
      .map((item) => h("tr", {}, h("td", { class: "when" }, dateText(item.at)), h("td", {}, item.actorName), h("td", {}, h("span", { class: "k-chip" }, item.action)), h("td", { class: "what" }, item.detail))));
  };
  draw();
  modal({
    title: "활동 기록", size: "xwide",
    sub: list.length ? `최근 ${list.length}건` : null,
    body: list.length
      ? [h("input", { type: "search", placeholder: "이름·작업·내용 검색", "aria-label": "활동 기록 검색", oninput: (e) => draw(e.target.value) }),
        h("div", { class: "k-scroll" }, h("table", { class: "k-table k-logs" },
          h("thead", {}, h("tr", {}, ["시각", "누가", "작업", "내용"].map((x) => h("th", {}, x)))), rows))]
      : h("p", { class: "k-empty" }, "기록이 없습니다.")
  });
}

export function operateView(app, root) {
  const current = () => app.match(app.state.activeMatchId);

  function changeRules() {
    const match = current();
    const rules = clone(match.rules);
    const preview = h("div", { class: "k-preview-box" });
    const update = () => {
      const teams = app.teams(match.id);
      const before = rankTeams(teams, match.rules);
      const after = rankTeams(teams, rules);
      preview.replaceChildren(h("table", { class: "k-table" },
        h("thead", {}, h("tr", {}, ["팀", "순위", "점수", "목표"].map((x) => h("th", {}, x)))),
        h("tbody", {}, after.map((row) => {
          const old = before.find((item) => item.team.id === row.team.id);
          const diff = (a, b) => (a === b ? String(b ?? "—") : `${a ?? "—"} → ${b ?? "—"}`);
          return h("tr", {}, h("td", { class: "name" }, row.team.name), h("td", {}, diff(old.rank, row.rank)),
            h("td", {}, diff(old.score.score, row.score.score)), h("td", {}, diff(old.score.target, row.score.target)));
        }))));
    };
    const form = rulesForm(rules, update, { locked: true });
    update();
    const reason = h("input", { maxlength: "100", placeholder: "예: 치킨 점수 조정" });
    modal({
      title: "진행 중 규칙 변경", size: "xwide",
      sub: "모든 팀의 기존 기록에 바로 적용됩니다. 아래 ‘적용하면’에서 순위 변화를 먼저 확인하세요.",
      body: [form, h("section", { class: "k-apply" }, h("h3", {}, "적용하면"), preview), field("변경 사유 (필수)", reason)],
      actions: [{ label: "규칙 적용", run: async () => {
        if (!reason.value.trim()) { toast("변경 사유를 입력해 주세요.", "error"); return false; }
        if (app.teams(match.id).some((team) => teamBase(team.players, rules).base <= 0)) { toast("기준 점수가 0이 되는 팀이 있어 적용할 수 없습니다.", "error"); return false; }
        return Boolean(await run(() => store.changeRules(match.id, rules, reason.value.trim()), "적용했습니다."));
      } }]
    });
  }

  function editMaps() {
    const match = current();
    const chosen = new Set(match.maps.map((m) => m.id));
    const all = [...match.maps, ...app.settings.maps.filter((m) => !chosen.has(m.id) && m.active !== false)];
    const boxes = all.map((m) => ({ map: m, box: h("input", { type: "checkbox", checked: chosen.has(m.id) }) }));
    modal({
      title: "이번 회차 맵 목록", wide: true,
      sub: "켜 둔 맵만 팀 시트에서 고를 수 있습니다. 이미 저장한 기록은 그대로입니다.",
      body: Object.entries(GROUP_LABEL).map(([group, label]) => h("section", { class: "k-map-pick" },
        h("h4", {}, h("span", { class: `k-group ${group}` }, label)),
        h("div", { class: "k-map-toggles" }, boxes.filter(({ map }) => map.group === group)
          .map(({ map, box }) => h("label", { class: "k-toggle-chip" }, box, h("span", {}, map.name)))))),
      actions: [{ label: "저장", run: async () => {
        // 뺀 맵은 목록에 남기고 선택만 막아, 이미 저장된 기록의 이름이 유지되게 한다.
        const maps = boxes.filter(({ map, box }) => box.checked || chosen.has(map.id)).map(({ map, box }) => ({ ...map, active: box.checked }));
        for (const group of new Set(match.rules.rotation)) {
          if (!maps.some((m) => m.group === group && m.active)) { toast("로테이션에 쓰는 그룹은 맵이 하나 이상 있어야 합니다.", "error"); return false; }
        }
        return Boolean(await run(() => store.changeMatchMaps(match.id, maps), "저장했습니다."));
      } }]
    });
  }

  function addTeam() {
    if (!app.members) return toast("채널 사용자를 불러오는 중입니다. 잠시 뒤 다시 눌러 주세요.", "error");
    const match = current();
    const size = TEAM_SIZE[match.rules.mode];
    const teams = app.teams(match.id);
    const taken = new Set(teams.flatMap((t) => t.players.filter(Boolean).map((p) => p.pid)));
    const tiers = app.settings.tiers;
    // 참가할 수 있는 사람은 채널의 승인된 사용자뿐이다. 명단에 아직 없는 사람은 추가할 때 올린다.
    const pending = pendingUids(app);
    const free = channelPlayers(app).filter((p) => p.active && !taken.has(p.pid) && (p.pid || !pending.has(p.uid)));
    const chosen = [];
    const manual = {};
    const list = h("div", { class: "k-chips" });
    const picked = h("div", {});
    const name = h("input", { maxlength: "30", placeholder: "비우면 첫 선수 이름 + 팀" });
    const person = (key) => free.find((p) => p.key === key);
    const tierOf = (key) => tiers.find((t) => t.id === person(key)?.tier);
    const draw = () => {
      list.replaceChildren(...free.map((p) => h("button", { type: "button", class: `k-person ${chosen.includes(p.key) ? "on" : ""}`, onclick: () => {
        const at = chosen.indexOf(p.key);
        if (at >= 0) chosen.splice(at, 1);
        else if (chosen.length < size) chosen.push(p.key);
        else return toast(`한 팀은 ${size}명까지입니다.`, "error");
        draw();
      } }, chosen.includes(p.key) ? "✓ " : "", p.name, h("small", {}, ` ${tierOf(p.key)?.name || "미배정"}`))));
      // 고른 자리를 팀 인원만큼 미리 보여 준다.
      picked.replaceChildren(...Array.from({ length: size }, (_, i) => {
        const id = chosen[i];
        if (!id) return h("p", { class: "k-slot empty" }, h("i", {}, i + 1), "왼쪽에서 선수를 고르세요");
        return h("div", { class: "k-slot" }, h("i", {}, i + 1), h("b", {}, person(id).name),
          tierOf(id) ? h("small", {}, `목표 ${tierOf(id).goal} · 사망 −${tierOf(id).death}`)
            : h("span", {}, ["goal", "death"].map((key) => h("input", { type: "number", min: "0", placeholder: key === "goal" ? "목표" : "사망", "aria-label": key === "goal" ? "목표 점수" : "사망 감점", value: manual[id]?.[key] ?? "",
              onchange: (e) => { manual[id] = { ...manual[id], [key]: parseCount(e.target.value) }; } }))));
      }));
    };
    draw();
    modal({
      title: "중간 참여 팀 추가", size: "xwide",
      sub: "기존 팀은 바꿀 수 없습니다. 새 팀은 1라운드부터 시작합니다.",
      body: h("div", { class: "k-two-pane" },
        h("section", {}, h("h4", {}, "아직 팀이 없는 사람"), free.length ? list : h("p", { class: "k-empty" }, "남은 채널 사용자가 없습니다."),
          pending.size ? h("p", { class: "muted" }, `계정 연결이 필요한 ${pending.size}명은 명단·티어에서 먼저 연결해 주세요.`) : null),
        h("section", {}, h("h4", {}, "새 팀"), picked, field("팀 이름", name))),
      actions: [{ label: "팀 추가", run: async () => {
        if (!chosen.length) { toast("선수를 골라 주세요.", "error"); return false; }
        const players = Array.from({ length: size }, (_, i) => {
          const id = chosen[i];
          if (!id) return null;
          const tier = tierOf(id);
          return { pid: person(id).pid, name: person(id).name, tier: tier?.id || null, tierName: tier?.name || "미배정",
            goal: tier ? num(tier.goal) : manual[id]?.goal ?? null, death: tier ? num(tier.death) : manual[id]?.death ?? null };
        });
        if (players.some((p) => p && (!Number.isFinite(p.goal) || !Number.isFinite(p.death)))) { toast("미배정 인원의 목표·사망 점수를 입력해 주세요.", "error"); return false; }
        if (teamBase(players, match.rules).base <= 0) { toast("팀 기준 점수가 0점이라 추가할 수 없습니다.", "error"); return false; }
        const title = name.value.trim() || autoTeamName(players);
        if (teams.some((t) => normalizeName(t.name) === normalizeName(title))) { toast("같은 팀 이름이 있습니다.", "error"); return false; }
        const pids = await ensureEntries(app, chosen.map(person));
        if (!pids) return false;
        pids.forEach((pid, i) => { players[i].pid = pid; });
        const order = Math.max(-1, ...teams.map((t) => t.order)) + 1;
        return Boolean(await run(() => store.addLateTeam(match.id, { id: newId("t"), name: title, players }, order, app.roster), "팀을 추가했습니다."));
      } }]
    });
  }

  async function finish() {
    const match = current();
    const counted = await run(() => store.recountTeams(match.id, match, app.teams(match.id)));
    if (!counted) return;
    const warnings = [];
    for (const team of counted) {
      const partial = Object.entries(team.sheet).filter(([, r]) => hasPartialInput(r, team.players)).map(([n]) => n);
      const bad = Object.entries(team.sheet).filter(([, r]) => r.m && botExceedsKills(r, team.players)).map(([n]) => n);
      if (partial.length) warnings.push(`${team.name}: 맵을 안 고른 입력 ${partial.join(", ")}라운드 (점수에서 빠집니다)`);
      if (bad.length) warnings.push(`${team.name}: 봇킬 확인 필요 ${bad.join(", ")}라운드`);
    }
    const ranked = rankTeams(counted, match.rules);
    const reason = h("input", { maxlength: "100", placeholder: warnings.length ? "경고가 있어 사유가 필요합니다" : "메모 (선택)" });
    modal({
      title: "회차를 종료할까요?", size: "xwide",
      sub: "지금 점수가 최종 결과가 되고 개인 전적에 반영됩니다.",
      body: [
        warnings.map((w) => h("div", { class: "k-notice warn" }, w)),
        h("div", { class: "k-podium-row" }, ranked.filter((row) => row.rank && row.rank <= 3).slice(0, 3).map(({ team, score, rank }) =>
          h("div", { class: `p${rank}` }, h("small", {}, rank === 1 ? "🏆 1위" : `${rank}위`), h("b", {}, team.name), h("span", {}, `${score.score}점`)))),
        rankTable(ranked, { compact: true }),
        h("p", { class: "muted" }, "참가자가 오프라인 상태에서 입력하고 아직 보내지 못한 기록은 확인할 수 없습니다."),
        field(warnings.length ? "종료 사유 (필수)" : "메모 (선택)", reason)
      ],
      actions: [{ label: "종료 확정", kind: "danger", run: async () => {
        if (warnings.length && !reason.value.trim()) { toast("사유를 입력해 주세요.", "error"); return false; }
        const ok = await run(() => store.endMatch(match.id, counted, match.rules, reason.value.trim()), "종료했습니다.");
        if (ok) app.go(`match/${match.id}`);
        return Boolean(ok);
      } }]
    });
  }

  async function remove() {
    const match = current();
    const reason = await askText("회차 삭제", `"${match.title}"을(를) 삭제합니다. 관리자는 기록 화면에서 복구할 수 있습니다.`, { confirm: "삭제" });
    if (reason !== null && await run(() => store.deleteMatch(match.id, reason), "삭제했습니다.")) app.go("home");
  }

  function render() {
    if (!app.isManager) return h("p", { class: "k-empty" }, "관리자만 볼 수 있습니다.");
    app.watchMembers();
    const match = current();
    if (!match) return h("section", { class: "panel k-blank" },
      h("h3", {}, "진행 중인 회차가 없습니다"),
      h("p", { class: "muted" }, "회차를 시작하면 규칙, 참가 팀, 마감을 여기에서 관리합니다."),
      h("div", { class: "k-blank-actions" },
        button("+ 새 회차 만들기", () => createNewMatch(app), "primary"),
        button("경기 현황으로", () => app.go("home"), "ghost")));
    const teams = app.teams(match.id);
    if (!teams) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");
    const ranked = rankTeams(teams, match.rules);
    const allOut = teams.length && teams.every((t) => t.state === "surrendered");
    // 누가 입력이 밀렸는지, 마지막으로 언제 바뀌었는지 한눈에 보이게 한다.
    const playing = ranked.filter((row) => row.team.state !== "surrendered");
    const lead = Math.max(0, ...playing.map((row) => row.score.rounds));
    const latest = playing.filter((row) => row.score.rounds && row.team.updatedAt).sort((a, b) => b.team.updatedAt - a.team.updatedAt)[0];
    const waiting = playing.filter((row) => row.score.rounds < lead - 1 || !row.score.rounds);
    const activity = [
      ["마지막 입력", ({ team, score }) => (score.rounds && team.updatedAt ? agoText(team.updatedAt) : "입력 없음")]
    ];
    const summary = (label, value, note) => h("div", {}, h("dt", {}, label), h("dd", {}, value, note ? h("small", {}, note) : null));
    // 왼쪽은 팀 상황, 오른쪽은 관리 작업. 되돌리기 어려운 마감은 맨 아래 따로 둔다.
    const action = (title, note, onclick) => h("button", { type: "button", class: "k-action", onclick }, h("b", {}, title), h("small", {}, note));
    return h("div", { class: "k-live k-ops" },
      h("div", { class: "k-live-main" },
        allOut ? h("div", { class: "k-notice warn" }, "모든 팀이 서렌했습니다. 종료하거나, 서렌을 취소하거나, 새 팀을 추가할 수 있습니다.") : null,
        h("dl", { class: "k-tiles" },
          summary("지금까지", lead ? `${lead}라운드` : "시작 전", "가장 많이 입력한 팀 기준"),
          summary("마지막 입력", latest ? agoText(latest.team.updatedAt) : "—", latest ? latest.team.name : "아직 입력 없음"),
          summary("입력이 밀린 팀", lead ? `${waiting.length}팀` : "—", lead && waiting.length ? waiting.map((row) => row.team.name).join(", ") : "모두 따라오고 있습니다")),
        h("section", { class: "panel" },
          h("h3", {}, "팀별 진행 상황"),
          h("p", { class: "muted" }, "팀 이름을 누르면 그 팀 시트로 가서 가점·패널티, 불판 복구, 서렌 취소를 할 수 있습니다."),
          rankTable(ranked, { onPick: (tid) => app.go(`sheet/${match.id}/${tid}`), more: activity }))),
      h("aside", { class: "k-live-side" },
        h("section", { class: "panel" },
          h("div", { class: "k-title-row" }, h("h2", {}, match.title), h("span", { class: "k-chip live" }, "● 진행 중")),
          ruleList(match.rules)),
        h("section", { class: "panel k-board-panel" },
          h("h3", {}, "방송 화면"),
          app.publicDoc.enabled ? [
            boardPickers(app),
            h("div", { class: "k-row" },
              button("OBS 주소 복사", () => copyAddress(app.boardUrl()), "small"),
              button("열어 보기", () => window.open(app.boardUrl(), "_blank", "noopener"), "ghost small"))
          ] : [
            h("p", { class: "muted" }, "꺼져 있습니다. 켜야 OBS와 시청자 화면이 열립니다."),
            button("설정에서 켜기", () => app.go("settings"), "ghost small")
          ]),
        h("section", { class: "panel k-actions" },
          h("h3", {}, "경기 중 관리"),
          action("규칙 변경", "점수·치킨·봇킬 규칙", changeRules),
          action("맵 목록", "이번 회차에서 고를 수 있는 맵", editMaps),
          action("+ 중간 참여 팀", "늦게 온 사람으로 팀 추가", addTeam),
          action("활동 기록", "누가 무엇을 바꿨는지", showLogs)),
        h("section", { class: "panel k-finish" },
          h("h3", {}, "마감"),
          button("■ 회차 종료", finish, "danger big wide"),
          button("이 회차 삭제", remove, "ghost wide"))));
  }

  const screen = liveView(root, render);
  // "3분 전" 같은 표시가 멈춰 있지 않도록 1분마다 다시 그린다.
  const tick = setInterval(() => screen.redraw(), 60000);
  return { update: screen.update, destroy() { clearInterval(tick); screen.destroy(); } };
}

function agoText(at) {
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}시간 전`;
  return dateText(at);
}
