// 팀 시트: 엑셀형 표와 모바일 간편 입력. 두 화면은 같은 저장 대기열을 쓴다.

import * as store from "./store.js";
import {
  GROUP_LABEL, GROUP_SHORT, MODE_LABEL, botExceedsKills, computeStats, groupOfRound, hasPartialInput, mapCycle,
  newId, num, parseCheck, parseCount, rankTeams, roundScore, teamScore, visibleRows
} from "./calc.js";
import { askText, button, dateText, field, h, modal, rankTable, run, showConfirm, toast } from "./ui.js";

const UNDO_LIMIT = 50;
// 표에는 입력한 라운드와 여유 몇 줄만 펼친다. 나머지는 접어 두고 필요할 때 늘린다.
const MIN_GRID_ROWS = 20;
const SPARE_ROWS = 3;
const prefKey = "hnsiteKillSheetPref";

function loadPref() {
  try { return JSON.parse(localStorage.getItem(prefKey)) || {}; } catch { return {}; }
}

export function sheetView(app, root, { matchId, teamId }) {
  const pref = { detail: false, rank: false, mode: window.innerWidth < 720 ? "simple" : "grid", ...loadPref() };
  const savePref = () => localStorage.setItem(prefKey, JSON.stringify(pref));

  let gen = null;
  let server = null;
  let stopSheet = null;
  let queue = { pending: [], undo: [], redo: [] };
  let storageKey = "";
  let busy = false;
  let blocked = "";
  let offline = false;
  let conflicts = [];
  let invalid = new Set();
  let savedAt = 0;
  let timer = 0;
  let retryDelay = 3000;
  let structure = "";
  let grid = null;
  let sel = null;
  let dragging = false;
  let simpleRound = 0;
  let destroyed = false;
  let moreRows = 0;

  // 넓은 화면에서는 CSS가 점수판·도구·위험 버튼·순위를 표 오른쪽에 모은다.
  const headHost = h("div", { class: "k-sheet-head" });
  const statsHost = h("div", { class: "k-sheet-stats" });
  const noticeHost = h("div", { class: "k-sheet-notices" });
  const toolHost = h("div", { class: "k-sheet-tools" });
  const bodyHost = h("div", { class: "k-sheet-body" });
  const dangerHost = h("div", { class: "k-sheet-danger" });
  const rankHost = h("aside", { class: "k-side-rank hidden" });
  root.classList.add("k-sheet");
  root.replaceChildren(headHost, statsHost, noticeHost, toolHost, bodyHost, dangerHost, rankHost);

  const match = () => app.match(matchId);
  const teams = () => app.teams(matchId);
  const team = () => teams()?.find((item) => item.id === teamId);
  const rules = () => match().rules;
  const isMine = () => team()?.players.some((p) => p && p.pid === app.myPid());
  const canSee = () => app.isManager || isMine();
  const canEdit = () => Boolean(match()?.status === "active" && team()?.state === "playing" && app.canWrite && canSee() && !blocked);
  const view = () => store.applyOps(server || {}, queue.pending, rules().dupAllowed);
  const rowCount = () => visibleRows(view(), team().rows);
  const baseGridRows = () => {
    const current = view();
    const players = team().players;
    const used = Object.keys(current).map(Number).filter((n) => current[n]?.m || hasPartialInput(current[n], players));
    return Math.max(MIN_GRID_ROWS, Math.ceil((Math.max(0, ...used) + SPARE_ROWS) / 5) * 5);
  };
  const gridRows = () => Math.min(rowCount(), baseGridRows() + moreRows);
  // 접어 둔 라운드까지 내려가거나 붙여넣을 때 표를 늘린다.
  function showRows(last) {
    if (!grid || last <= grid.total || grid.total >= rowCount()) return;
    moreRows += Math.ceil((last - grid.total) / 10) * 10;
    if (document.activeElement) delete document.activeElement.dataset.dirty;
    refresh();
  }
  // 값은 넣었지만 맵을 안 고른 라운드. 점수 계산에서 빠지므로 화면에서 알려 준다.
  const missingMaps = () => {
    const current = view();
    const players = team().players;
    return Object.keys(current).map(Number).filter((n) => hasPartialInput(current[n], players)).sort((a, b) => a - b);
  };

  function goToMap(n) {
    if (pref.mode === "simple") {
      document.activeElement?.blur?.();
      simpleRound = n;
      paintSimple();
      bodyHost.querySelector(".k-map-pick")?.scrollIntoView({ block: "center" });
    } else {
      const select = grid?.inputs[`${n}:m`];
      select?.scrollIntoView({ block: "center" });
      select?.focus();
    }
  }

  /* ---------- 저장 대기열 ---------- */

  function persist() {
    if (!storageKey) return;
    try {
      if (queue.pending.length || queue.undo.length || queue.redo.length) localStorage.setItem(storageKey, JSON.stringify(queue));
      else localStorage.removeItem(storageKey);
    } catch {
      toast("이 기기에 임시 저장을 하지 못했습니다. 저장 완료를 확인해 주세요.", "error");
    }
  }

  function schedule(delay = 600) {
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }

  async function flush() {
    if (destroyed || busy || blocked || conflicts.length || !queue.pending.length || !team()) return;
    if (!navigator.onLine) { offline = true; refresh(); return; }
    busy = true;
    refreshStatus();
    const sent = queue.pending.slice();
    const sentGen = gen;
    try {
      const result = await store.saveSheet({ mid: matchId, tid: teamId, gen: sentGen, ops: sent, rules: rules() });
      offline = false;
      retryDelay = 3000;
      if (sentGen === gen) {
        if (result.blocked) blocked = result.blocked;
        else if (result.conflicts) conflicts = result.conflicts;
        else {
          queue.pending = queue.pending.filter((op) => !result.done.includes(op.id));
          server = result.rounds;
          invalid = new Set(result.invalid);
          if (result.done.length) savedAt = Date.now();
        }
      }
    } catch (error) {
      console.warn("시트 저장 실패", error);
      if (error.code === "permission-denied") blocked = "저장 권한이 없습니다. 관리자에게 알려 주세요.";
      else {
        offline = true;
        schedule(retryDelay);
        retryDelay = Math.min(retryDelay * 2, 60000);
      }
    }
    busy = false;
    persist();
    refresh();
    if (!offline && queue.pending.some((op) => !sent.some((item) => item.id === op.id))) schedule();
  }

  function push(cells, record = true) {
    const changed = cells.filter((cell) => cell.before !== cell.after);
    if (!changed.length || !canEdit()) return;
    const op = { id: newId("o"), cells: changed };
    queue.pending.push(op);
    if (record) {
      queue.undo = [...queue.undo, { cells: changed }].slice(-UNDO_LIMIT);
      queue.redo = [];
    }
    persist();
    refresh();
    schedule();
  }

  function setCell(key, after) {
    push([{ k: key, before: store.readCell(view(), key), after }]);
  }

  function undo(redo = false) {
    if (!canEdit()) return;
    const source = redo ? queue.redo : queue.undo;
    const op = source.pop();
    if (!op) return toast(redo ? "다시 실행할 작업이 없습니다." : "되돌릴 작업이 없습니다.");
    const current = view();
    const expected = (cell) => (redo ? cell.before : cell.after);
    if (op.cells.some((cell) => store.readCell(current, cell.k) !== expected(cell))) {
      persist();
      return toast("그 사이 다른 사람이 같은 칸을 고쳐서 되돌릴 수 없습니다.", "error");
    }
    (redo ? queue.undo : queue.redo).push(op);
    push(op.cells.map((cell) => (redo ? cell : { k: cell.k, before: cell.after, after: cell.before })), false);
  }

  function discardPending() {
    queue = { pending: [], undo: [], redo: [] };
    conflicts = [];
    invalid = new Set();
    blocked = "";
    persist();
    refresh();
  }

  function resolveConflict(conflict, useMine) {
    for (const op of queue.pending) {
      for (const cell of op.cells) if (cell.k === conflict.k) {
        if (useMine) cell.before = conflict.server;
        else cell.drop = true;
      }
      op.cells = op.cells.filter((cell) => !cell.drop);
    }
    queue.pending = queue.pending.filter((op) => op.cells.length);
    queue.undo = queue.undo.filter((op) => !op.cells.some((cell) => cell.k === conflict.k));
    conflicts = conflicts.filter((item) => item !== conflict);
    if (!useMine) server = store.applyOps(server, [{ cells: [{ k: conflict.k, after: conflict.server }] }], rules().dupAllowed);
    persist();
    refresh();
    schedule(100);
  }

  /* ---------- 시트 구독 ---------- */

  function openSheet() {
    const current = team();
    if (!current || !canSee() || current.gen === gen) return;
    if (gen !== null && queue.pending.length) toast("불판 전 저장하지 못한 입력은 반영하지 않았습니다.", "error");
    stopSheet?.();
    gen = current.gen;
    server = null;
    blocked = "";
    conflicts = [];
    invalid = new Set();
    sel = null;
    simpleRound = 0;
    moreRows = 0;
    storageKey = `hnsiteKillQueue:${app.channelId}:${matchId}:${teamId}:${gen}:${app.uid}`;
    try { queue = JSON.parse(localStorage.getItem(storageKey)) || { pending: [], undo: [], redo: [] }; }
    catch { queue = { pending: [], undo: [], redo: [] }; }
    structure = "";
    stopSheet = store.watchSheet(matchId, teamId, gen, (rounds, error) => {
      if (error) { server = {}; blocked = "이 팀의 시트를 볼 수 없습니다."; }
      else server = rounds || {};
      refresh();
      if (queue.pending.length) schedule(300);
    });
  }

  const onOnline = () => { offline = false; schedule(100); };
  const onUnload = (event) => { if (queue.pending.length) event.preventDefault(); };
  const onMouseUp = () => { dragging = false; };
  window.addEventListener("online", onOnline);
  window.addEventListener("beforeunload", onUnload);
  document.addEventListener("mouseup", onMouseUp);

  /* ---------- 상단 요약 ---------- */

  function statusNode() {
    let text = savedAt ? `✓ 저장 완료 ${new Date(savedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : "✓ 저장됨";
    let kind = "ok";
    if (blocked) [text, kind] = ["⚠ 저장 불가", "bad"];
    else if (conflicts.length) [text, kind] = [`⚠ 충돌 ${conflicts.length}칸`, "bad"];
    else if (offline && queue.pending.length) [text, kind] = [`📴 임시 저장 ${queue.pending.length}건`, "wait"];
    else if (invalid.size) [text, kind] = [`⚠ 확인 필요 ${invalid.size}라운드`, "bad"];
    else if (busy || queue.pending.length) [text, kind] = ["저장 중…", "wait"];
    if (match().status !== "active") [text, kind] = ["읽기 전용", "wait"];
    // 저장은 됐어도 맵이 없으면 점수에 안 들어가므로 "저장 완료" 대신 알린다.
    const missing = kind === "ok" ? missingMaps() : [];
    if (missing.length) {
      return h("button", { type: "button", class: "k-save bad", onclick: () => goToMap(missing[0]) },
        missing.length === 1 ? `⚠ ${missing[0]}라운드 맵 선택 필요` : `⚠ 맵 선택 필요 ${missing.length}곳`);
    }
    return h("span", { class: `k-save ${kind}` }, text);
  }

  function refreshStatus() {
    headHost.querySelector(".k-save")?.replaceWith(statusNode());
  }

  function drawHead() {
    const current = team();
    const score = teamScore(current, rules());
    const ranked = rankTeams(teams(), rules());
    const mine = ranked.find((row) => row.team.id === teamId);
    const fact = (label, value, extra) => h("div", {}, h("dt", {}, label), h("dd", {}, value, extra ? h("small", {}, extra) : null));
    const width = Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100));
    let preview = null;
    if (queue.pending.length && server) {
      const next = teamScore({ ...current, stats: computeStats(view(), current.players, rules().rotation) }, rules()).score;
      if (next !== score.score) preview = h("em", {}, `저장되면 ${next}점`);
    }
    const picker = app.isManager
      ? h("select", { class: "k-team-pick", "aria-label": "팀 전환", value: teamId, onchange: (e) => app.go(`sheet/${matchId}/${e.target.value}`) },
        teams().map((item) => h("option", { value: item.id }, item.name)))
      : h("h2", {}, current.name);

    headHost.replaceChildren(
      h("div", { class: "k-sheet-title" },
        picker,
        h("span", { class: "k-chip" }, `${match().title} · ${MODE_LABEL[rules().mode]}`),
        current.state === "surrendered" ? h("span", { class: "k-chip bad" }, "🏳 서렌") : null,
        score.reached ? h("span", { class: "k-chip good" }, "🎯 목표 달성") : null,
        statusNode()),
      h("p", { class: "k-sheet-players" }, current.players.filter(Boolean).map((p) => h("span", {}, p.name, h("small", {}, p.tierName || "미배정")))),
      // 간편 입력에서는 긴 점수판 대신 한 줄 요약만 보여 준다.
      h("p", { class: "k-sheet-sub" }, h("b", {}, score.open ? `${score.score}점` : `${score.score} / ${score.target}점`),
        score.open ? "" : ` · ${score.reached ? "목표 달성" : `${score.remain}점 남음`}`, ` · ${mine?.rank ? `${mine.rank}위` : "순위 없음"}`, preview ? [" · ", preview.cloneNode(true)] : null)
    );
    statsHost.replaceChildren(
      h("div", { class: "k-scorebox" },
        h("small", {}, "현재 점수"),
        h("p", {}, h("b", {}, score.score), h("span", {}, score.open ? "점" : ` / 목표 ${score.target}점`)),
        score.open ? null : h("span", { class: "k-bar", role: "img", "aria-label": `목표의 ${Math.round(width)}%` }, h("i", { style: `width:${width}%` })),
        score.open ? null : h("strong", { class: score.reached ? "done" : "" }, score.reached ? "🎯 목표 달성" : `목표까지 ${score.remain}점`),
        preview),
      h("dl", { class: "k-facts" },
        fact("순위", mine?.rank ? `${mine.rank}위` : "—", `${teams().length}팀 중`),
        score.open ? null : fact("달성률", `${score.pct.toFixed(2)}%`, "기준 점수 대비"),
        fact("경기 · 치킨", `${score.rounds} · ${score.chickens}`),
        fact("불판", `${current.resets}회`),
        score.open ? null : fact("기준 점수", score.base, score.extra ? `최소 보정 +${score.extra}` : `목표 ${rules().goalPct / 100}%`))
    );
  }

  function drawNotices() {
    const items = [];
    if (blocked) {
      items.push(h("div", { class: "k-notice bad" }, h("span", {}, blocked),
        queue.pending.length ? button("임시 입력 버리기", discardPending, "ghost small") : null));
    }
    for (const conflict of conflicts) {
      const [n, a, b] = conflict.k.split(":");
      const label = b !== undefined ? `${team().players[a]?.name} ${{ k: "킬", d: "딜", x: "사망" }[b]}` : { m: "맵", c: "치킨", b: "봇킬" }[a];
      const show = (value) => (a === "m" ? mapName(value) : value === true ? "체크" : value === false ? "해제" : value ?? "빈칸");
      items.push(h("div", { class: "k-notice bad" },
        h("span", {}, `${n}라운드 ${label}: 저장된 값 ${show(conflict.server)} · 내 값 ${show(conflict.mine)}`),
        button("저장된 값 유지", () => resolveConflict(conflict, false), "ghost small"),
        button("내 값 적용", () => resolveConflict(conflict, true), "small")));
    }
    if (invalid.size) {
      items.push(h("div", { class: "k-notice warn" }, `${[...invalid].join(", ")}라운드: 봇킬이 팀 전체 킬보다 많아 아직 저장하지 않았습니다. 킬이나 봇 수를 고치면 자동으로 저장됩니다.`));
    }
    const adjustments = (team().adj || []).filter((item) => item.active !== false);
    if (adjustments.length) {
      items.push(h("div", { class: "k-notice" }, "관리자 가감점: ",
        adjustments.map((item) => h("span", { class: `k-chip ${item.kind === "bonus" ? "good" : "bad"}` }, `${item.kind === "bonus" ? "+" : "−"}${item.amount} ${item.reason}`))));
    }
    noticeHost.replaceChildren(...items);
  }

  /* ---------- 도구 모음 ---------- */

  function drawTools() {
    const current = team();
    const edit = canEdit();
    const active = match().status === "active" && app.canWrite;
    const tools = [
      h("div", { class: "k-seg" },
        button("표 입력", () => { pref.mode = "grid"; savePref(); structure = ""; refresh(); }, pref.mode === "grid" ? "on" : ""),
        button("간편 입력", () => { pref.mode = "simple"; savePref(); structure = ""; refresh(); }, pref.mode === "simple" ? "on" : "")),
      button("↶ 실행 취소", () => undo(false), "ghost", { disabled: !edit || !queue.undo.length, title: "Ctrl+Z" }),
      button("↷ 다시 실행", () => undo(true), "ghost", { disabled: !edit || !queue.redo.length, title: "Ctrl+Y" }),
      pref.mode === "grid" ? button(pref.detail ? "세부 점수 접기" : "세부 점수", () => { pref.detail = !pref.detail; savePref(); structure = ""; refresh(); }, "ghost") : null,
      button(pref.rank ? "순위 접기" : "순위 보기", () => { pref.rank = !pref.rank; savePref(); refresh(); }, "ghost"),
      active && app.isManager ? button("가점·패널티", openAdjust, "ghost") : null,
      active && app.isManager && current.stack.length && current.state === "playing" ? button("불판 복구", restore, "ghost") : null,
      active && current.state === "surrendered" && app.isManager ? button("서렌 취소", () => surrender(false), "") : null
    ];
    toolHost.replaceChildren(...tools.filter(Boolean));
    // 되돌리기 어려운 버튼은 다른 도구와 떨어진 자리에 둔다.
    dangerHost.replaceChildren(...[
      active && current.state === "playing" && canSee() ? button("🔥 불판", reset, "warn") : null,
      active && current.state === "playing" && canSee() ? button("🏳 서렌", () => surrender(true), "ghost out") : null
    ].filter(Boolean));
  }

  async function reset() {
    if (queue.pending.length) return toast("저장이 끝난 뒤에 불판할 수 있습니다.", "error");
    if (!navigator.onLine) return toast("불판은 인터넷이 연결된 상태에서만 할 수 있습니다.", "error");
    const ok = await showConfirm(`${team().name}의 모든 라운드와 가점·패널티를 비우고 1라운드부터 다시 시작합니다.\n이전 기록은 관리자만 복구할 수 있습니다.`,
      { title: "불판할까요?", confirmText: "불판", danger: true });
    if (ok) await run(() => store.resetTeam(matchId, teamId, team().name), "불판했습니다.");
  }

  async function surrender(on) {
    if (on && queue.pending.length) return toast("저장이 끝난 뒤에 서렌할 수 있습니다.", "error");
    const ok = await showConfirm(on
      ? `${team().name}이(가) 서렌합니다. 기록은 남지만 입력이 잠기고 순위에서 빠집니다. 취소는 관리자만 할 수 있습니다.`
      : `${team().name}의 서렌을 취소하고 이어서 진행합니다.`,
    { title: on ? "서렌할까요?" : "서렌을 취소할까요?", confirmText: on ? "서렌" : "서렌 취소", danger: on });
    if (ok) await run(() => store.setSurrender(matchId, teamId, on, team().name), on ? "서렌했습니다." : "서렌을 취소했습니다.");
  }

  async function restore() {
    if (queue.pending.length) return toast("저장이 끝난 뒤에 복구해 주세요.", "error");
    const last = team().stack.at(-1);
    const reason = await askText("불판 복구", `${dateText(last.at)} ${last.byName}님의 불판 이전 기록으로 되돌립니다. 지금 입력한 기록은 따로 보관되고 집계에서 빠집니다.`, { confirm: "복구" });
    if (reason !== null) await run(() => store.restoreReset(matchId, teamId, team().name, reason), "복구했습니다.");
  }

  function openAdjust() {
    // 가점인지 패널티인지는 큰 버튼 두 개로 고르게 해서 잘못 넣지 않게 한다.
    const kind = { value: "bonus" };
    const kinds = [["bonus", "+ 가점"], ["penalty", "− 패널티"]].map(([value, label]) => h("button", { type: "button", class: `k-kind ${value}`, "aria-pressed": String(value === kind.value),
      onclick: () => { kind.value = value; kinds.forEach((el) => el.setAttribute("aria-pressed", String(el.classList.contains(value)))); } }, label));
    const amount = h("input", { type: "number", min: "1", step: "1", inputmode: "numeric", placeholder: "점수" });
    const quick = [1, 5, 10, 20].map((n) => button(`${n}점`, () => { amount.value = n; }, "ghost small"));
    const reason = h("input", { maxlength: "100", placeholder: "예: 지각, 미션 성공" });
    const list = (team().adj || []).map((item) => h("li", { class: item.active === false ? "off" : "" },
      h("b", { class: item.kind }, `${item.kind === "bonus" ? "+" : "−"}${item.amount}`),
      h("div", {}, h("span", {}, item.reason), h("small", {}, `${item.byName} ${dateText(item.at)}${item.active === false ? " · 취소됨" : ""}`)),
      item.active === false ? null : button("취소", async (e) => {
        e.target.disabled = true;
        await run(() => store.cancelAdjustment(matchId, teamId, item.id, team().name), "취소했습니다.");
        close();
      }, "ghost small")));
    const close = modal({
      title: `${team().name} 가점·패널티`,
      body: [
        h("div", { class: "k-kinds", role: "group", "aria-label": "종류" }, kinds),
        h("div", { class: "k-amount" }, field("점수", amount), h("div", {}, quick)),
        field("사유 (필수)", reason),
        h("h4", {}, "지금까지 넣은 내역"),
        list.length ? h("ul", { class: "k-adj" }, list) : h("p", { class: "k-empty" }, "아직 없습니다.")
      ],
      actions: [{ label: "적용", run: async () => {
        const value = parseCount(amount.value);
        if (!value) { toast("1 이상의 정수를 입력해 주세요.", "error"); return false; }
        if (!reason.value.trim()) { toast("사유를 입력해 주세요.", "error"); return false; }
        return Boolean(await run(() => store.addAdjustment(matchId, teamId, { kind: kind.value, amount: value, reason: reason.value.trim() }, team().name), "적용했습니다."));
      } }]
    });
  }

  /* ---------- 표 입력 ---------- */

  const mapName = (id) => (id ? match().maps.find((m) => m.id === id)?.name || app.settings.maps.find((m) => m.id === id)?.name || id : "빈칸");

  function columns() {
    const list = [{ id: "m", type: "map" }];
    team().players.forEach((player, slot) => {
      list.push({ id: `${slot}:k`, type: "num", slot, label: "킬" }, { id: `${slot}:d`, type: "num", slot, label: "딜" }, { id: `${slot}:x`, type: "check", slot, label: "사망" });
    });
    list.push({ id: "c", type: "check", label: "치킨" }, { id: "b", type: "num", label: "봇" });
    return list;
  }

  const DETAIL = [["kill", "킬점"], ["damage", "딜점"], ["death", "사망"], ["chicken", "치킨"], ["bot", "봇"]];

  function buildGrid() {
    const cols = columns();
    const players = team().players;
    const total = gridRows();
    const rows = [];
    const inputs = {};

    const body = h("tbody", {});
    for (let n = 1; n <= total; n += 1) {
      const group = groupOfRound(rules().rotation, n);
      const scoreCell = h("td", { class: "score" });
      const detail = pref.detail ? DETAIL.map(() => h("td", { class: "detail" })) : [];
      const cells = cols.map((col, c) => {
        const locked = col.slot !== undefined && !players[col.slot];
        let input;
        const aria = `${n}라운드 ${col.slot !== undefined ? players[col.slot]?.name || "빈 자리" : ""} ${col.label || "맵"}`;
        if (col.type === "map") {
          const options = match().maps.filter((m) => m.group === group && m.active !== false);
          input = h("select", { "aria-label": aria }, h("option", { value: "" }, "맵 선택"),
            options.map((m) => h("option", { value: m.id, "data-name": m.name }, m.name)));
        } else if (col.type === "check") {
          input = h("input", { type: "checkbox", "aria-label": aria });
        } else {
          input = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", "aria-label": aria });
        }
        if (locked) input.disabled = true;
        input.dataset.n = n;
        input.dataset.c = c;
        inputs[`${n}:${col.id}`] = input;
        const slotClass = col.slot !== undefined ? `slot${col.slot % 2}` : "";
        return h("td", { class: `${col.type} ${slotClass} ${locked ? "locked" : ""} ${col.id === "m" ? "sticky-map" : ""}`, "data-n": n, "data-c": c },
          col.type === "map" ? h("span", { class: `k-group ${group}`, title: GROUP_LABEL[group] }, GROUP_SHORT[group]) : null, input);
      });
      const row = h("tr", {}, h("th", { scope: "row" }, n), cells, scoreCell, detail);
      rows[n] = { row, scoreCell, detail, group };
      body.append(row);
    }

    const totals = h("tr", { class: "totals" });
    const head = h("thead", {},
      h("tr", {},
        h("th", { rowspan: "2" }, "#"),
        h("th", { rowspan: "2", class: "sticky-map" }, "맵"),
        players.map((player, i) => h("th", { colspan: "3", class: `player slot${i % 2}` },
          player ? [h("b", {}, player.name), h("small", {}, `${player.tierName} · ${rules().scoreOnly ? "" : `목표 ${player.goal} · `}사망 −${player.death}`)] : h("small", {}, "빈 자리"))),
        h("th", { rowspan: "2" }, "치킨"),
        h("th", { rowspan: "2" }, "봇킬"),
        h("th", { rowspan: "2" }, "점수"),
        pref.detail ? DETAIL.map(([, label]) => h("th", { rowspan: "2", class: "detail" }, label)) : null),
      h("tr", {}, players.map((_, i) => ["킬", "딜", "사망"].map((label) => h("th", { class: `slot${i % 2}` }, label)))));

    const table = h("table", { class: "k-grid" }, head, body, h("tfoot", {}, totals));
    grid = { table, rows, inputs, cols, totals, total };
    bindGrid(table);
    const cycleHost = h("div", { class: "k-cycle" });
    grid.cycleHost = cycleHost;
    const hidden = rowCount() - total;
    bodyHost.replaceChildren(...[
      cycleHost,
      h("div", { class: "k-grid-wrap" }, table),
      h("div", { class: "k-grid-foot" },
        hidden > 0 ? button(`＋ 라운드 더 보기 (${total + 1}~${rowCount()})`, () => { moreRows += 10; refresh(); }, "ghost small") : null)
    ]);
  }

  function paintCycle(current) {
    const cycle = mapCycle(current, rules().rotation, match().maps);
    const names = (ids) => ids.map(mapName).join(", ") || "없음";
    const open = grid.cycleHost.querySelector("details")?.open;
    const missing = missingMaps();
    grid.cycleHost.replaceChildren(h("details", { open: Boolean(open) },
      h("summary", {}, `배틀로얄 맵 ${cycle.cycle}주기 · ${rules().dupAllowed ? "중복 허용" : "중복 경고"}`,
        missing.length ? h("b", { class: "k-need-text" }, ` · ⚠ ${missing.join(", ")}라운드는 맵을 골라야 점수에 들어갑니다`) : null),
      h("p", {}, `사용: ${names([...cycle.used])} / 남음: ${names(cycle.pool.filter((id) => !cycle.used.has(id)))}`)));
    return cycle;
  }

  function paintGrid() {
    const current = view();
    const players = team().players;
    const cycle = paintCycle(current);
    const edit = canEdit();
    const conflictKeys = new Set(conflicts.map((item) => item.k));
    const pendingKeys = new Set(queue.pending.flatMap((op) => op.cells.map((cell) => cell.k)));

    for (const [key, input] of Object.entries(grid.inputs)) {
      const value = store.readCell(current, key);
      const locked = input.closest("td").classList.contains("locked");
      input.disabled = locked || !edit;
      if (!(document.activeElement === input && input.dataset.dirty)) {
        if (input.type === "checkbox") input.checked = Boolean(value);
        else if (input.tagName === "SELECT") {
          if (value && ![...input.options].some((o) => o.value === value)) input.append(h("option", { value, "data-name": mapName(value) }, mapName(value)));
          input.value = value;
        } else input.value = locked ? "" : value ?? "";
      }
      const cell = input.closest("td");
      cell.classList.toggle("pending", pendingKeys.has(key));
      cell.classList.toggle("conflict", conflictKeys.has(key));
    }

    const sum = players.map(() => ({ k: 0, d: 0, x: 0 }));
    let chickens = 0;
    let bots = 0;
    let points = 0;
    for (let n = 1; n <= grid.total; n += 1) {
      const round = current[n];
      const item = grid.rows[n];
      const bad = botExceedsKills(round, players);
      const partial = hasPartialInput(round, players);
      const warn = cycle.warn.has(n);
      let score = null;
      if (round?.m) {
        score = roundScore(round, players, rules(), item.group);
        players.forEach((_, i) => {
          sum[i].k += num(round.p?.[i]?.k);
          sum[i].d += num(round.p?.[i]?.d);
          sum[i].x += round.p?.[i]?.x ? 1 : 0;
        });
        chickens += round.c ? 1 : 0;
        bots += num(round.b);
        if (!bad) points += score.total;
      }
      item.row.className = `${round?.m ? "done" : ""} ${bad ? "invalid" : ""} ${warn ? "dup" : ""} ${partial ? "nomap" : ""}`;
      item.scoreCell.textContent = bad ? "⚠ 봇" : score ? score.total : partial ? "맵?" : "";
      item.scoreCell.title = bad ? "봇킬이 팀 전체 킬보다 많습니다." : score
        ? `킬 ${score.kill} + 딜 ${score.damage} − 사망 ${score.death} + 치킨 ${score.chicken} − 봇 ${score.bot}`
        : partial ? "맵을 고르면 점수에 반영됩니다." : "";
      item.detail.forEach((cell, i) => { cell.textContent = score ? score[DETAIL[i][0]] : ""; });
      const select = grid.inputs[`${n}:m`];
      select.title = warn ? "이번 주기에 이미 사용한 맵입니다." : "";
      if (document.activeElement !== select && item.group === "BR") {
        for (const option of select.options) {
          if (option.value) option.textContent = `${option.dataset.name}${cycle.used.has(option.value) && select.value !== option.value ? " (사용)" : ""}`;
        }
      }
    }

    grid.totals.replaceChildren(
      h("th", {}, "합"), h("th", { class: "sticky-map" }, "합계"),
      ...players.flatMap((player, i) => (player ? [sum[i].k, sum[i].d, sum[i].x] : ["—", "—", "—"]).map((v) => h("td", {}, v))),
      h("td", {}, chickens), h("td", {}, bots), h("td", { class: "score" }, points),
      ...(pref.detail ? DETAIL.map(() => h("td", { class: "detail" })) : []));
    paintSelection();
  }

  /* ---------- 표 조작: 선택, 이동, 복사, 붙여넣기 ---------- */

  const posOf = (node) => {
    const cell = node.closest?.("td[data-c]");
    return cell ? { n: Number(cell.dataset.n), c: Number(cell.dataset.c) } : null;
  };
  const range = () => sel && {
    n1: Math.min(sel.a.n, sel.b.n), n2: Math.max(sel.a.n, sel.b.n),
    c1: Math.min(sel.a.c, sel.b.c), c2: Math.max(sel.a.c, sel.b.c)
  };
  const rangeSize = () => { const r = range(); return r ? (r.n2 - r.n1 + 1) * (r.c2 - r.c1 + 1) : 0; };
  const inputAt = (n, c) => grid.inputs[`${n}:${grid.cols[c]?.id}`];

  function paintSelection() {
    grid.table.querySelectorAll("td.sel").forEach((cell) => cell.classList.remove("sel"));
    const r = range();
    if (!r || rangeSize() < 2) return;
    for (let n = r.n1; n <= r.n2; n += 1) {
      for (let c = r.c1; c <= r.c2; c += 1) inputAt(n, c)?.closest("td").classList.add("sel");
    }
  }

  function focusCell(n, c, step = 0) {
    let col = c;
    while (col >= 0 && col < grid.cols.length) {
      const input = inputAt(n, col);
      if (!input) return false;
      if (!input.disabled) {
        input.focus();
        input.select?.();
        input.scrollIntoView({ block: "nearest", inline: "nearest" });
        sel = { a: { n, c: col }, b: { n, c: col } };
        paintSelection();
        return true;
      }
      if (!step) return false;
      col += step;
    }
    return false;
  }

  function commit(input) {
    delete input.dataset.dirty;
    const key = `${input.dataset.n}:${grid.cols[input.dataset.c].id}`;
    if (input.type === "checkbox") return setCell(key, input.checked);
    if (input.tagName === "SELECT") return setCell(key, input.value);
    const value = parseCount(input.value);
    if (Number.isNaN(value)) {
      toast("0 이상의 정수만 입력할 수 있습니다.", "error");
      input.value = store.readCell(view(), key) ?? "";
      return;
    }
    setCell(key, value);
  }

  function selectedKeys() {
    const r = range();
    const keys = [];
    if (!r) return keys;
    for (let n = r.n1; n <= r.n2; n += 1) {
      for (let c = r.c1; c <= r.c2; c += 1) if (inputAt(n, c) && !inputAt(n, c).disabled) keys.push({ n, c, key: `${n}:${grid.cols[c].id}` });
    }
    return keys;
  }

  const emptyValue = (type) => (type === "check" ? false : type === "map" ? "" : null);

  function clearSelection() {
    const current = view();
    document.activeElement?.dataset && delete document.activeElement.dataset.dirty;
    push(selectedKeys().map(({ c, key }) => ({ k: key, before: store.readCell(current, key), after: emptyValue(grid.cols[c].type) })));
  }

  function selectionText() {
    const r = range();
    const current = view();
    const lines = [];
    for (let n = r.n1; n <= r.n2; n += 1) {
      const line = [];
      for (let c = r.c1; c <= r.c2; c += 1) {
        const col = grid.cols[c];
        const value = store.readCell(current, `${n}:${col.id}`);
        line.push(col.type === "check" ? (value ? "1" : "0") : col.type === "map" ? (value ? mapName(value) : "") : value ?? "");
      }
      lines.push(line.join("\t"));
    }
    return lines.join("\n");
  }

  function paste(text) {
    const data = text.replace(/\r/g, "").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));
    const r = range();
    if (!r) return;
    const single = data.length === 1 && data[0].length === 1;
    const height = single ? r.n2 - r.n1 + 1 : data.length;
    const width = single ? r.c2 - r.c1 + 1 : Math.max(...data.map((line) => line.length));
    showRows(r.n1 + height - 1);
    const current = view();
    const cells = [];
    const fail = (message) => toast(`붙여넣지 않았습니다: ${message}`, "error");
    for (let dy = 0; dy < height; dy += 1) {
      for (let dx = 0; dx < width; dx += 1) {
        const raw = single ? data[0][0] : data[dy][dx] ?? "";
        const n = r.n1 + dy;
        const c = r.c1 + dx;
        const input = inputAt(n, c);
        if (!input) return fail("표 범위를 넘습니다.");
        if (input.disabled) return fail("빈 자리 칸이 포함되어 있습니다.");
        const col = grid.cols[c];
        let value;
        if (col.type === "num") value = parseCount(raw);
        else if (col.type === "check") value = parseCheck(raw);
        else {
          const name = raw.trim();
          value = name === "" ? "" : [...input.options].find((o) => o.value && (o.value === name || o.dataset.name === name))?.value ?? null;
        }
        if (value === null && col.type !== "num") return fail(`${n}라운드의 "${raw}" 값을 알 수 없습니다.`);
        if (Number.isNaN(value)) return fail(`${n}라운드의 "${raw}"은(는) 0 이상의 정수가 아닙니다.`);
        cells.push({ k: `${n}:${col.id}`, before: store.readCell(current, `${n}:${col.id}`), after: value });
      }
    }
    if (document.activeElement) delete document.activeElement.dataset.dirty;
    push(cells);
    sel = { a: { n: r.n1, c: r.c1 }, b: { n: r.n1 + height - 1, c: r.c1 + width - 1 } };
    paintGrid();
  }

  function bindGrid(table) {
    table.addEventListener("input", (event) => { if (event.target.type === "text") event.target.dataset.dirty = "1"; });
    table.addEventListener("change", (event) => commit(event.target));
    table.addEventListener("focusout", (event) => { if (event.target.dataset.dirty) commit(event.target); });
    table.addEventListener("focusin", (event) => {
      const pos = posOf(event.target);
      if (!pos || dragging) return;
      const r = range();
      const inside = r && rangeSize() > 1 && pos.n >= r.n1 && pos.n <= r.n2 && pos.c >= r.c1 && pos.c <= r.c2;
      if (!inside) { sel = { a: pos, b: pos }; paintSelection(); }
      if (event.target.type === "text") event.target.select();
    });
    table.addEventListener("mousedown", (event) => {
      const pos = posOf(event.target);
      if (!pos || event.button !== 0) return;
      if (event.shiftKey && sel) {
        event.preventDefault();
        sel.b = pos;
      } else {
        sel = { a: pos, b: pos };
        dragging = true;
      }
      paintSelection();
    });
    table.addEventListener("mouseover", (event) => {
      const pos = dragging && posOf(event.target);
      if (pos) { sel.b = pos; paintSelection(); }
    });
    table.addEventListener("keydown", (event) => {
      const pos = posOf(event.target);
      if (!pos) return;
      const input = event.target;
      const move = (dn, dc) => {
        event.preventDefault();
        if (event.shiftKey && event.key.startsWith("Arrow")) {
          sel.b = { n: Math.max(1, Math.min(grid.total, sel.b.n + dn)), c: Math.max(0, Math.min(grid.cols.length - 1, sel.b.c + dc)) };
          paintSelection();
          return;
        }
        if (input.dataset.dirty) commit(input);
        showRows(pos.n + dn);
        focusCell(pos.n + dn, pos.c + dc, dc);
      };
      if (event.ctrlKey || event.metaKey) {
        const key = event.key.toLowerCase();
        if (key === "z" || key === "y") {
          event.preventDefault();
          if (input.dataset.dirty) commit(input);
          undo(key === "y" || event.shiftKey);
        }
        return;
      }
      const caretAtEdge = (side) => input.type !== "text" || input.value === ""
        || (input.selectionStart === 0 && input.selectionEnd === input.value.length)
        || (side < 0 ? input.selectionEnd === 0 : input.selectionStart === input.value.length);
      if (event.key === "ArrowUp") move(-1, 0);
      else if (event.key === "ArrowDown") move(1, 0);
      else if (event.key === "ArrowLeft" && (event.shiftKey || caretAtEdge(-1))) move(0, -1);
      else if (event.key === "ArrowRight" && (event.shiftKey || caretAtEdge(1))) move(0, 1);
      else if (event.key === "Enter") move(event.shiftKey ? -1 : 1, 0);
      else if (event.key === "Escape") {
        delete input.dataset.dirty;
        paintGrid();
        input.select?.();
      } else if ((event.key === "Delete" || event.key === "Backspace") && (rangeSize() > 1 || input.type !== "text")) {
        event.preventDefault();
        clearSelection();
      }
    });
    table.addEventListener("copy", (event) => {
      if (rangeSize() < 2) return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", selectionText());
    });
    table.addEventListener("cut", (event) => {
      if (rangeSize() < 2) return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", selectionText());
      clearSelection();
    });
    table.addEventListener("paste", (event) => {
      const text = event.clipboardData.getData("text/plain");
      if (!/[\t\n]/.test(text.replace(/[\r\n]+$/, "")) && rangeSize() < 2) return;
      event.preventDefault();
      if (canEdit()) paste(text);
    });
  }

  /* ---------- 간편 입력 ---------- */

  function paintSimple() {
    const current = view();
    const players = team().players;
    const total = rowCount();
    if (!simpleRound) {
      simpleRound = 1;
      while (current[simpleRound]?.m && simpleRound < total) simpleRound += 1;
    }
    const n = simpleRound = Math.min(Math.max(1, simpleRound), total);
    const round = current[n] || {};
    const group = groupOfRound(rules().rotation, n);
    const edit = canEdit();
    const cycle = mapCycle(current, rules().rotation, match().maps);
    const go = (next) => { simpleRound = next; paintSimple(); };
    const active = document.activeElement;
    // 값을 치는 중에 다른 사람의 저장이 들어와도 키보드가 닫히지 않게 한다.
    if (bodyHost.contains(active) && active.tagName === "INPUT" && active.closest(".k-simple")) return;
    // 휴대폰은 버튼을 눌러도 커서가 입력칸에 남을 수 있어, 먼저 입력을 확정한다.
    const tap = (action) => () => { document.activeElement?.blur?.(); action(); };
    const stored = (key) => num(store.readCell(view(), key));

    const stepper = (key, value, label) => h("div", { class: "k-stepper" },
      h("span", {}, label),
      button("−", tap(() => setCell(key, Math.max(0, stored(key) - 1))), "ghost", { disabled: !edit, "aria-label": `${label} 빼기` }),
      h("input", { type: "text", inputmode: "numeric", value: value ?? "", placeholder: "0", disabled: !edit, "aria-label": label,
        onchange: (e) => {
          const parsed = parseCount(e.target.value);
          if (Number.isNaN(parsed)) { toast("0 이상의 정수만 입력할 수 있습니다.", "error"); e.target.value = value ?? ""; }
          else setCell(key, parsed);
        },
        onblur: () => setTimeout(() => { if (!destroyed && pref.mode === "simple") paintSimple(); }, 150) }),
      button("+", tap(() => setCell(key, stored(key) + 1)), "ghost", { disabled: !edit, "aria-label": `${label} 더하기` }));

    const score = round.m ? roundScore(round, players, rules(), group) : null;
    const maps = match().maps.filter((m) => (m.group === group && m.active !== false) || m.id === round.m);
    const need = hasPartialInput(round, players);
    const sum = (field) => players.reduce((total, player, i) => total + (player ? num(round.p?.[i]?.[field]) : 0), 0);

    // 컴퓨터에서는 왼쪽에 라운드 목록을 두어 지난 라운드를 보고 바로 고른다.
    const used = Object.keys(current).map(Number).filter((no) => current[no]?.m || hasPartialInput(current[no], players));
    const listed = Math.min(total, Math.max(20, Math.max(0, n, ...used) + 3));
    const scrolled = bodyHost.querySelector(".k-round-list")?.scrollTop || 0;
    const roundList = h("ol", { class: "k-round-list", "aria-label": "라운드 목록" }, Array.from({ length: listed }, (_, index) => {
      const no = index + 1;
      const item = current[no] || {};
      const kind = groupOfRound(rules().rotation, no);
      const partial = hasPartialInput(item, players);
      return h("li", {}, h("button", {
        type: "button", class: `${no === n ? "on" : ""} ${partial ? "need" : ""}`, "aria-current": no === n ? "true" : null, onclick: tap(() => go(no))
      }, h("i", {}, no), h("span", { class: `k-group ${kind}` }, GROUP_SHORT[kind]),
        h("b", {}, item.m ? mapName(item.m) : partial ? "맵 선택 필요" : "—"),
        h("em", {}, item.m ? `${roundScore(item, players, rules(), kind).total}점` : "")));
    }));

    bodyHost.replaceChildren(h("div", { class: "k-simple-wrap" }, roundList, h("div", { class: "k-simple" },
      h("div", { class: "k-round-nav" },
        button("◀", tap(() => go(n - 1)), "ghost", { disabled: n <= 1, "aria-label": "이전 라운드" }),
        h("div", {}, h("b", {}, `${n}라운드`), h("span", { class: `k-group ${group}` }, GROUP_LABEL[group])),
        button("▶", tap(() => go(n + 1)), "ghost", { disabled: n >= total, "aria-label": "다음 라운드" })),
      // 안내 줄은 항상 자리를 차지한다. 값을 누르는 중에 화면이 밀리지 않게 하려는 것.
      h("div", { class: `k-map-pick ${need ? "need" : ""}` },
        h("p", { role: need ? "alert" : null }, need ? "⚠ 맵을 골라야 점수에 들어갑니다" : round.m ? "맵" : "맵을 먼저 고르세요"),
        h("div", { class: "k-map-chips" }, maps.map((m) => button(
          `${m.name}${group === "BR" && cycle.used.has(m.id) && round.m !== m.id ? " (사용)" : ""}`,
          tap(() => setCell(`${n}:m`, round.m === m.id ? "" : m.id)), round.m === m.id ? "on" : "ghost", { disabled: !edit })))),
      cycle.warn.has(n) ? h("div", { class: "k-notice warn" }, "이번 주기에 이미 사용한 맵입니다.") : null,
      players.map((player, i) => {
        if (!player) return null;
        const cell = round.p?.[i] || {};
        const life = (dead, label) => button(label, tap(() => setCell(`${n}:${i}:x`, dead)), Boolean(cell.x) === dead ? (dead ? "danger" : "on") : "ghost",
          { disabled: !edit, "aria-pressed": String(Boolean(cell.x) === dead) });
        return h("section", { class: "k-player-card" },
          h("header", {}, h("b", {}, player.name), h("small", {}, player.tierName),
            h("span", { class: "k-life", role: "group", "aria-label": `${player.name} 생존 여부` }, life(false, "생존"), life(true, "사망"))),
          h("div", { class: "k-inputs" },
            stepper(`${n}:${i}:k`, cell.k ?? null, "킬"),
            h("div", { class: "k-stepper" }, h("span", {}, "딜"),
              h("input", { class: "wide", type: "text", inputmode: "numeric", value: cell.d ?? "", placeholder: "0", disabled: !edit, "aria-label": `${player.name} 딜`,
                onchange: (e) => {
                  const parsed = parseCount(e.target.value);
                  if (Number.isNaN(parsed)) toast("0 이상의 정수만 입력할 수 있습니다.", "error");
                  else setCell(`${n}:${i}:d`, parsed);
                },
                onblur: () => setTimeout(() => { if (!destroyed && pref.mode === "simple") paintSimple(); }, 150) }))));
      }),
      h("section", { class: "k-player-card k-extra-card" },
        button(round.c ? "☑ 치킨" : "☐ 치킨", tap(() => setCell(`${n}:c`, !round.c)), round.c ? "on wide" : "ghost wide", { disabled: !edit, "aria-pressed": String(Boolean(round.c)) }),
        stepper(`${n}:b`, round.b ?? null, "봇킬")),
      botExceedsKills(round, players) ? h("div", { class: "k-notice warn" }, "봇킬이 팀 전체 킬보다 많습니다.") : null,
      score ? h("p", { class: "k-round-detail" }, `킬 ${score.kill} + 딜 ${score.damage} − 사망 ${score.death} + 치킨 ${score.chicken} − 봇 ${score.bot}`) : null,
      h("div", { class: "k-round-total" },
        h("div", {}, h("b", {}, `이 라운드 ${sum("k")}킬 · ${sum("d")}딜`), h("small", {}, score ? `${score.total}점` : "맵을 고르면 점수에 반영됩니다.")),
        button("다음 라운드 ▶", tap(() => go(n + 1)), "primary", { disabled: n >= total })))));
    // 목록은 다시 그려도 보던 위치를 지키고, 고른 라운드가 가려지면 따라간다.
    const list = bodyHost.querySelector(".k-round-list");
    const chosen = list?.querySelector("button.on")?.parentElement;
    if (list && chosen) {
      list.scrollTop = scrolled;
      if (chosen.offsetTop < list.scrollTop) list.scrollTop = chosen.offsetTop;
      else if (chosen.offsetTop + chosen.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = chosen.offsetTop + chosen.offsetHeight - list.clientHeight;
    }
  }

  /* ---------- 그리기 ---------- */

  function refresh() {
    if (destroyed) return;
    if (!match() || !teams()) { bodyHost.replaceChildren(h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…")); return; }
    if (!team()) { bodyHost.replaceChildren(h("p", { class: "k-empty" }, "팀을 찾을 수 없습니다.")); return; }
    if (!canSee()) {
      for (const host of [headHost, statsHost, toolHost, dangerHost]) host.replaceChildren();
      bodyHost.replaceChildren(h("p", { class: "k-empty" }, "내 팀의 시트만 볼 수 있습니다."));
      return;
    }
    openSheet();
    root.dataset.mode = pref.mode;
    drawHead();
    rankHost.classList.toggle("hidden", !pref.rank);
    if (pref.rank) rankHost.replaceChildren(h("h3", {}, "실시간 순위"), rankTable(rankTeams(teams(), rules()), { compact: true, mine: teamId, onPick: app.isManager ? (tid) => app.go(`sheet/${matchId}/${tid}`) : null }));
    if (server === null) { bodyHost.replaceChildren(h("p", { class: "k-empty hn-wait-inline" }, "시트를 불러오는 중입니다…")); structure = ""; return; }
    drawNotices();
    drawTools();
    const next = JSON.stringify([pref.mode, pref.detail, gen, rowCount(), pref.mode === "grid" ? gridRows() : 0, team().players.map((p) => p?.pid), rules().rotation, match().maps.map((m) => [m.id, m.name, m.active])]);
    if (pref.mode === "simple") {
      structure = next;
      grid = null;
      paintSimple();
      return;
    }
    if (next !== structure || !grid) {
      const active = document.activeElement;
      const keep = bodyHost.contains(active) && active.dataset.n ? posOf(active) : null;
      if (keep && active.dataset.dirty) return; // 입력 중인 칸은 확정된 뒤에 다시 만든다.
      const scroller = bodyHost.querySelector(".k-grid-wrap");
      const offset = scroller ? [scroller.scrollLeft, scroller.scrollTop] : null;
      structure = next;
      buildGrid();
      paintGrid();
      if (offset) bodyHost.querySelector(".k-grid-wrap").scrollTo(...offset);
      if (keep) focusCell(keep.n, keep.c);
      return;
    }
    paintGrid();
  }

  refresh();
  return {
    update: refresh,
    destroy() {
      if (document.activeElement?.dataset?.dirty) commit(document.activeElement);
      if (queue.pending.length && !busy) flush();
      destroyed = true;
      clearTimeout(timer);
      stopSheet?.();
      window.removeEventListener("online", onOnline);
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("mouseup", onMouseUp);
    }
  };
}
