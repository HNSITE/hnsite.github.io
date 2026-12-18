// 방송 화면에 무엇을 보여 줄지 고르는 버튼. 설정과 경기 운영 화면이 함께 쓴다.
// 고른 값은 kill/public 에 저장되고, OBS에 열어 둔 방송용 주소가 바로 따라 바뀐다.

import * as store from "./store.js";
import { button, h, run, toast } from "./ui.js";

const VIEWS = [["team", "팀 순위"], ["kills", "개인 킬"], ["damage", "개인 딜"], ["rotate", "자동 전환"]];
const LAYOUTS = [["wide", "가로"], ["narrow", "세로"]];

const choice = (label, options, current, key) => h("div", { class: "k-board-choice" },
  h("span", {}, label),
  h("div", { class: "k-seg", role: "group", "aria-label": label }, options.map(([id, text]) =>
    button(text, () => { if (id !== current) run(() => store.setPublicBoard({ [key]: id }), `방송 화면: ${text}`); },
      current === id ? "on" : "", { "aria-pressed": String(current === id) }))));

export function boardPickers(app) {
  return [
    choice("보여줄 것", VIEWS, app.publicDoc.view || "team", "view"),
    choice("화면 모양", LAYOUTS, app.publicDoc.layout || "wide", "layout")
  ];
}

export async function copyAddress(url) {
  try {
    await navigator.clipboard.writeText(url);
    toast("주소를 복사했습니다.");
  } catch {
    toast("주소를 직접 선택해 복사해 주세요.", "error");
  }
}
