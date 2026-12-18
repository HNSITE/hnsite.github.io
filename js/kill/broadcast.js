// 방송 화면 패널. 설정과 경기 운영 화면이 같은 패널을 쓴다.
// 고른 값은 kill/public 에 저장되고, OBS에 열어 둔 방송용 주소가 바로 따라 바뀐다.

import * as store from "./store.js";
import { button, h, run, showConfirm, toast } from "./ui.js";
import { PAID_ONLY } from "../plan.js";

const VIEWS = [["team", "팀 순위"], ["kills", "개인 킬"], ["damage", "개인 딜"], ["rotate", "자동 전환"]];
const LAYOUTS = [["wide", "가로"], ["narrow", "세로"]];

// allowed: 쓸 수 있는 값. 나머지는 잠금 표시만 하고, 눌러도 바뀌지 않는다.
const choice = (label, options, current, key, allowed = null) => h("div", { class: "k-board-choice" },
  h("span", {}, label),
  h("div", { class: "k-seg", role: "group", "aria-label": label }, options.map(([id, text]) => {
    const locked = Boolean(allowed) && !allowed.includes(id);
    return button(locked ? `🔒 ${text}` : text, () => {
      if (locked) return toast(PAID_ONLY);
      if (id !== current) run(() => store.setPublicBoard({ [key]: id }), `방송 화면: ${text}`);
    }, `${current === id ? "on" : ""}${locked ? " locked" : ""}`, { "aria-pressed": String(current === id) });
  })));

export async function copyAddress(url) {
  try {
    await navigator.clipboard.writeText(url);
    toast("주소를 복사했습니다.");
  } catch {
    window.prompt("주소를 복사하세요.", url);
  }
}

// 켜는 순간에만 무엇이 공개되는지 묻는다. 화면에 설명을 늘어놓지 않는다.
async function turn(on) {
  if (on && !(await showConfirm("로그인 없이 누구나 팀 점수, 선수 누적 기록, 가감점 사유와 처리자 이름을 볼 수 있게 됩니다. 라운드별 시트와 이메일은 보이지 않습니다.",
    { title: "방송 화면을 켤까요?", confirmText: "켜기" }))) return;
  run(() => store.setPublicBoard({ enabled: on }), on ? "방송 화면을 켰습니다." : "방송 화면을 껐습니다.");
}

export function boardPanel(app) {
  const on = Boolean(app.publicDoc.enabled);
  const switcher = h("div", { class: "k-seg", role: "group", "aria-label": "방송 화면 켜기" },
    button("켜짐", () => { if (!on) turn(true); }, on ? "on" : "", { "aria-pressed": String(on) }),
    button("꺼짐", () => { if (on) turn(false); }, on ? "" : "on", { "aria-pressed": String(!on) }));
  return h("section", { class: "panel k-board-panel" },
    h("div", { class: "k-title-row" }, h("h3", {}, "방송 화면"), switcher),
    on ? [
      choice("보여줄 것", VIEWS, app.publicDoc.view || "team", "view", app.plan.limits.boardViews),
      choice("화면 모양", LAYOUTS, app.publicDoc.layout || "wide", "layout"),
      h("div", { class: "k-board-actions" },
        button("OBS 주소 복사", () => copyAddress(app.boardUrl()), "small"),
        button("시청자 주소 복사", () => copyAddress(app.boardUrl("")), "ghost small"),
        button("열어 보기", () => window.open(app.boardUrl(), "_blank", "noopener"), "ghost small"))
    ] : null);
}
