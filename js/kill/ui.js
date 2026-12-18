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

// 입력 칸의 풀이(hint)는 화면에 깔지 않고, 마우스를 올렸을 때만 보여 준다.
export const field = (label, control, hint) =>
  h("label", { class: "k-field", ...(hint ? { title: hint } : {}) }, h("span", {}, label), control);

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

export function modal({ title, sub, body, actions = [], wide = false, size = wide ? "wide" : "" }) {
  const close = () => {
    layer.remove();
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("hashchange", close);
  };
  const onKey = (event) => { if (event.key === "Escape") close(); };
  const footer = h("div", { class: "k-modal-actions" },
    button("닫기", close, "ghost"),
    actions.map((action) => button(action.label, async () => {
      if (await action.run() !== false) close();
    }, action.kind || "primary")));
  const layer = h("div", { class: "k-modal" },
    h("div", { class: "k-modal-back", onclick: close }),
    h("section", { class: `k-modal-card ${size}`, role: "dialog", "aria-modal": "true", "aria-label": title },
      h("header", {},
        h("div", {}, h("h2", {}, title), sub ? h("p", {}, sub) : null),
        h("button", { type: "button", class: "k-modal-x", "aria-label": "닫기", onclick: close }, "✕")),
      h("div", { class: "k-modal-body" }, body), footer));
  document.body.append(layer);
  document.addEventListener("keydown", onKey);
  // 뒤로 가기 등으로 화면이 바뀌면 창도 닫는다.
  window.addEventListener("hashchange", close);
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
      sub: message,
      body: input,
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

// 검색칸은 화면에서 떼지 않고 주변만 바꾼다. 떼었다 다시 만들면 한글 조합이 깨진다.
function patch(parent, nodes, active, selector) {
  const at = nodes.findIndex((node) => node instanceof Element && (node.matches(selector) || node.querySelector(selector)));
  const current = [...parent.children].find((child) => child.contains(active));
  if (at < 0 || !current || current.tagName !== nodes[at].tagName) return false;
  [...parent.childNodes].forEach((child) => { if (child !== current) child.remove(); });
  current.before(...nodes.slice(0, at));
  current.after(...nodes.slice(at + 1));
  if (current === active) {
    if (active.value !== nodes[at].value) active.value = nodes[at].value;
    return true;
  }
  current.className = nodes[at].className;
  if (!patch(current, [...nodes[at].childNodes], active, selector)) {
    current.replaceWith(nodes[at]);
    nodes[at].querySelector(selector)?.focus();
  }
  return true;
}

// 입력 중에는 다시 그리지 않고, 포커스가 빠지면 최신 상태로 그린다.
export function liveView(root, render) {
  let waiting = false;
  let pressed = false;
  let due = false;
  let timer = 0;

  const typing = () => {
    const active = document.activeElement;
    if (!root.contains(active)) return false;
    // 닉네임 추가칸은 Enter 뒤 비어 있으면 바로 그려야 방금 넣은 이름이 보인다.
    if (active.tagName === "TEXTAREA") return !(active.dataset.keep && active.value === "");
    return active.tagName === "INPUT" && !["checkbox", "radio", "button"].includes(active.type);
  };
  const draw = () => {
    waiting = false;
    due = false;
    const active = document.activeElement;
    const selector = root.contains(active) && active.dataset.keep ? `[data-keep="${active.dataset.keep}"]` : null;
    const nodes = [render()].flat(Infinity).filter(Boolean);
    if (selector && active.type === "search" && patch(root, nodes, active, selector)) return;
    root.replaceChildren(...nodes);
    if (selector) root.querySelector(selector)?.focus();
  };
  // 누르는 도중이나 Tab으로 옮겨 가는 도중에 화면을 바꾸면 클릭과 커서가 사라진다. 끝난 뒤에 그린다.
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (pressed) due = true; else draw(); }, 0);
  };
  // 선택 상자는 펼쳐지면 pointerup이 오지 않을 수 있어 "누르는 중"으로 치지 않는다.
  const onDown = (event) => { pressed = !event.target.closest?.("select"); };
  const onUp = () => { pressed = false; if (due) soon(); };
  const onBlur = () => setTimeout(() => { if (waiting && !typing()) soon(); }, 120);
  const listeners = [["pointerdown", onDown], ["pointerup", onUp], ["pointercancel", onUp]];
  listeners.forEach(([type, handler]) => document.addEventListener(type, handler, true));
  root.addEventListener("focusout", onBlur);
  draw();
  return {
    update: () => { if (typing()) waiting = true; else soon(); },
    redraw: soon,
    destroy: () => {
      clearTimeout(timer);
      root.removeEventListener("focusout", onBlur);
      listeners.forEach(([type, handler]) => document.removeEventListener(type, handler, true));
    }
  };
}

export function rankTable(rows, { mine, onPick, compact = false, more = [] } = {}) {
  if (!rows.length) return h("p", { class: "k-empty" }, "아직 팀이 없습니다.");
  // 모든 팀에 목표가 없으면(기준 점수 0) 목표·달성률 칸을 빼고 점수만 보여 준다.
  const goals = rows.some((row) => !row.score.open);
  const head = compact
    ? ["순위", "팀", "점수", ...(goals ? ["달성률"] : [])]
    : ["순위", "팀", goals ? "점수 / 목표" : "점수", ...(goals ? ["달성률"] : []), "경기", "치킨", "킬(순수)", "불판", ...more.map(([label]) => label)];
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
        h("td", { class: "num" }, h("b", {}, score.score), compact || score.open ? null : h("span", { class: "muted" }, ` / ${score.target}`)),
        // 목표가 없는 팀은 달성률 없이 점수만 보여 준다.
        !goals ? null : score.open ? h("td", { class: "num" }, h("span", { class: "muted" }, "—")) : h("td", { class: "num" },
          h("span", {}, `${score.pct.toFixed(2)}%`),
          h("span", { class: "k-bar" }, h("i", { style: `width:${Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100))}%` })),
          // 달성률이 100%를 넘어도 목표에는 모자랄 수 있어, 남은 점수를 함께 적는다.
          compact || out ? null : h("small", { class: "k-need" }, score.reached ? "목표 달성" : `목표까지 ${score.remain}점`)),
        compact ? null : [
          h("td", { class: "num" }, score.rounds),
          h("td", { class: "num" }, score.chickens),
          h("td", { class: "num" }, `${score.kills} (${score.pureKills})`),
          h("td", { class: "num" }, team.resets || 0),
          more.map(([, cell]) => h("td", { class: "num" }, cell({ team, score, rank })))
        ]);
    }))));
}
