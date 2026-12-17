// 작은 DOM 도우미. 사용자 입력 문자열은 항상 textContent로만 넣는다.

import { showConfirm, showNotice } from "../ui-dialog.js";

export { showConfirm, showNotice };

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [key, item] of Object.entries(props || {})) {
    if (item === false || item === null || item === undefined) continue;
    if (key === "class") el.className = item;
    else if (key === "value") value = item;
    else if (key === "dataset") Object.assign(el.dataset, item);
    else if (key.startsWith("on") && typeof item === "function") el.addEventListener(key.slice(2), item);
    else if (key === "checked" || key === "disabled" || key === "selected") el[key] = Boolean(item);
    else el.setAttribute(key, item === true ? "" : item);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  if (value !== undefined) el.value = value;
  return el;
}

export const button = (label, onclick, kind = "", extra = {}) =>
  h("button", { type: "button", class: `k-btn ${kind}`, onclick, ...extra }, label);

export const field = (label, control, hint) =>
  h("label", { class: "k-field" }, h("span", {}, label), control, hint ? h("small", {}, hint) : null);

export function dateText(ms) {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", year: "2-digit", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function toast(message, kind = "") {
  let host = document.getElementById("kToasts");
  if (!host) {
    host = h("div", { id: "kToasts", role: "status", "aria-live": "polite" });
    document.body.append(host);
  }
  const node = h("div", { class: `k-toast ${kind}` }, message);
  host.append(node);
  setTimeout(() => node.remove(), kind === "error" ? 5000 : 2600);
}

export async function run(action, success) {
  try {
    const result = await action();
    if (success) toast(success);
    return result ?? true;
  } catch (error) {
    console.error(error);
    toast(error.code === "permission-denied" ? "권한이 없어 저장하지 못했습니다." : error.message || "처리하지 못했습니다.", "error");
    return false;
  }
}

export function modal({ title, body, actions = [], wide = false }) {
  const close = () => {
    layer.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (event) => { if (event.key === "Escape") close(); };
  const footer = h("div", { class: "k-modal-actions" },
    button("닫기", close, "ghost"),
    actions.map((action) => button(action.label, async () => {
      if (await action.run() !== false) close();
    }, action.kind || "primary")));
  const layer = h("div", { class: "k-modal" },
    h("div", { class: "k-modal-back", onclick: close }),
    h("section", { class: `k-modal-card ${wide ? "wide" : ""}`, role: "dialog", "aria-modal": "true", "aria-label": title },
      h("h2", {}, title), h("div", { class: "k-modal-body" }, body), footer));
  document.body.append(layer);
  document.addEventListener("keydown", onKey);
  layer.querySelector("input, select, textarea")?.focus();
  return close;
}

// 사유를 받는 확인창. 취소하면 null.
export function askText(title, message, { required = true, value = "", confirm = "확인" } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const input = h("input", { value, maxlength: "200", placeholder: required ? "필수 입력" : "선택 입력" });
    const finish = (result) => { if (!done) { done = true; resolve(result); } };
    const close = modal({
      title,
      body: [h("p", { class: "muted" }, message), input],
      actions: [{ label: confirm, run: () => {
        if (required && !input.value.trim()) { toast("내용을 입력해 주세요.", "error"); return false; }
        finish(input.value.trim());
        return true;
      } }]
    });
    const layer = document.body.lastElementChild;
    new MutationObserver((_, observer) => {
      if (!layer.isConnected) { observer.disconnect(); finish(null); }
    }).observe(document.body, { childList: true });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (!required || input.value.trim())) { finish(input.value.trim()); close(); }
    });
    input.focus();
  });
}

export function download(name, text) {
  const link = h("a", { href: URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" })), download: name.replace(/[\\/:*?"<>|]/g, "_") });
  document.body.append(link);
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
}

// 입력 중에는 다시 그리지 않고, 포커스가 빠지면 최신 상태로 그린다.
export function liveView(root, render) {
  let waiting = false;
  const typing = () => {
    const active = document.activeElement;
    return root.contains(active) && (active.tagName === "TEXTAREA" || (active.tagName === "INPUT" && !["checkbox", "radio", "button"].includes(active.type)));
  };
  const draw = () => {
    waiting = false;
    const active = document.activeElement;
    const keep = root.contains(active) ? active.dataset.keep : null;
    root.replaceChildren(...[render()].flat(Infinity).filter(Boolean));
    if (keep) root.querySelector(`[data-keep="${keep}"]`)?.focus();
  };
  const onBlur = () => setTimeout(() => { if (waiting && !typing()) draw(); }, 120);
  root.addEventListener("focusout", onBlur);
  draw();
  return {
    update: () => { if (typing()) waiting = true; else draw(); },
    redraw: draw,
    destroy: () => root.removeEventListener("focusout", onBlur)
  };
}

export function rankTable(rows, { mine, onPick, compact = false } = {}) {
  if (!rows.length) return h("p", { class: "k-empty" }, "아직 팀이 없습니다.");
  const head = compact
    ? ["순위", "팀", "점수", "달성률"]
    : ["순위", "팀", "점수 / 목표", "달성률", "경기", "치킨", "킬(순수)", "불판"];
  return h("div", { class: "k-scroll" }, h("table", { class: "k-table k-rank" },
    h("thead", {}, h("tr", {}, head.map((label) => h("th", {}, label)))),
    h("tbody", {}, rows.map(({ team, score, rank }) => {
      const out = team.state === "surrendered";
      const name = h("td", { class: "name" },
        onPick ? h("button", { type: "button", class: "k-link", onclick: () => onPick(team.id) }, team.name) : team.name,
        team.id === mine ? h("span", { class: "k-chip me" }, "내 팀") : null,
        score.reached && !out ? h("span", { class: "k-chip good" }, "🎯 목표 달성") : null,
        compact ? null : h("small", {}, team.players.filter(Boolean).map((p) => p.name).join(" · ")));
      return h("tr", { class: `${team.id === mine ? "mine" : ""} ${out ? "out" : ""}` },
        h("td", { class: `place p${rank}` }, out ? "서렌" : rank),
        name,
        h("td", { class: "num" }, h("b", {}, score.score), compact ? null : h("span", { class: "muted" }, ` / ${score.target}`)),
        h("td", { class: "num" },
          h("span", {}, `${score.pct.toFixed(2)}%`),
          h("span", { class: "k-bar" }, h("i", { style: `width:${Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100))}%` }))),
        compact ? null : [
          h("td", { class: "num" }, score.rounds),
          h("td", { class: "num" }, score.chickens),
          h("td", { class: "num" }, `${score.kills} (${score.pureKills})`),
          h("td", { class: "num" }, team.resets || 0)
        ]);
    }))));
}
