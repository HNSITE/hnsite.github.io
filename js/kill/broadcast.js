// 방송 화면 패널. 설정과 경기 운영 화면이 같은 패널을 쓴다.
// 고른 값은 kill/public 에 저장되고, OBS에 열어 둔 방송용 주소가 바로 따라 바뀐다.

import * as store from "./store.js";
import { button, h, run, showConfirm, toast } from "./ui.js";

const LAYOUTS = [["wide", "가로"], ["narrow", "세로"]];

const choice = (label, options, current, key) => h("div", { class: "k-board-choice" },
  h("span", {}, label),
  h("div", { class: "k-seg", role: "group", "aria-label": label }, options.map(([id, text]) =>
    button(text, () => {
      if (id !== current) run(() => store.setPublicBoard({ [key]: id }), `방송 화면: ${text}`);
    }, current === id ? "on" : "", { "aria-pressed": String(current === id) }))));

// 여러 개를 동시에 켤 수 있는 칸: 켜짐/꺼짐 스위치. 켠 것만 방송 화면에 나온다.
const toggle = (label, key, current, turnOn = null) => h("div", { class: "k-board-choice" },
  h("span", {}, label),
  h("div", { class: "k-seg", role: "group", "aria-label": label },
    button("켜짐", () => { if (!current) (turnOn || (() => run(() => store.setPublicBoard({ [key]: true }), `${label}: 켜짐`)))(); }, current ? "on" : "", { "aria-pressed": String(current) }),
    button("꺼짐", () => { if (current) run(() => store.setPublicBoard({ [key]: false }), `${label}: 꺼짐`); }, current ? "" : "on", { "aria-pressed": String(!current) })));

// 팀정보를 보여 줄 방송인 목록. 예전에는 한 명(teamPid)만 저장해서, 목록이 없으면 그 한 명을 목록으로 본다.
export const streamersOf = (doc) => (Array.isArray(doc.streamers) ? doc.streamers : doc.teamPid ? [doc.teamPid] : []);

// 방송인은 여러 명을 넣을 수 있다. 사람마다 줄이 생기고, 그 줄의 OBS 주소로 열면 그 사람의 팀이 나온다.
function streamerPanel(app) {
  const list = streamersOf(app.publicDoc);
  const save = (next, text) => run(() => store.setPublicBoard({ streamers: next }), text);
  const nameOf = (pid) => app.roster?.[pid]?.name || "없는 선수";
  const url = (pid) => app.boardUrl(`&bg=clear&pid=${encodeURIComponent(pid)}`);
  const free = Object.entries(app.roster || {}).filter(([pid, person]) => person?.active !== false && !list.includes(pid))
    .sort((a, b) => String(a[1].name).localeCompare(String(b[1].name), "ko"));
  const add = h("select", { "aria-label": "방송인 추가", onchange: (event) => { if (event.target.value) save([...list, event.target.value], "방송인을 추가했습니다."); } },
    h("option", { value: "" }, "방송인 추가"), free.map(([pid, person]) => h("option", { value: pid }, person.name)));
  add.value = "";
  return h("div", { class: "k-board-streamers" },
    h("span", {}, "방송인"),
    list.map((pid) => h("div", { class: "k-streamer" },
      h("b", {}, nameOf(pid)),
      button("OBS 주소 복사", () => copyAddress(url(pid)), "small"),
      button("열어 보기", () => window.open(url(pid), "_blank", "noopener"), "ghost small"),
      button("빼기", () => save(list.filter((item) => item !== pid), "방송인을 뺐습니다."), "ghost small"))),
    free.length ? add : null);
}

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
  const showRank = app.publicDoc.showRank !== false;
  const showTeam = app.publicDoc.showTeam === true;
  // 팀정보를 켜는 순간, 방송인이 하나도 없으면 내 계정에 연결된 선수를 넣는다.
  const teamOn = () => run(() => store.setPublicBoard({ showTeam: true, ...(!streamersOf(app.publicDoc).length && app.myPid?.() ? { streamers: [app.myPid()] } : {}) }), "팀정보: 켜짐");
  const switcher = h("div", { class: "k-seg", role: "group", "aria-label": "방송 화면 켜기" },
    button("켜짐", () => { if (!on) turn(true); }, on ? "on" : "", { "aria-pressed": String(on) }),
    button("꺼짐", () => { if (on) turn(false); }, on ? "" : "on", { "aria-pressed": String(!on) }));
  return h("section", { class: "panel k-board-panel" },
    h("div", { class: "k-title-row" }, h("h3", {}, "방송 화면"), switcher),
    on ? [
      choice("화면 모양", LAYOUTS, app.publicDoc.layout || "wide", "layout"),
      toggle("실시간순위", "showRank", showRank),
      toggle("팀정보", "showTeam", showTeam, teamOn),
      showTeam ? streamerPanel(app) : null,
      h("div", { class: "k-board-actions" },
        button("OBS 주소 복사", () => copyAddress(app.boardUrl()), "small"),
        button("시청자 주소 복사", () => copyAddress(app.boardUrl("")), "ghost small"),
        button("열어 보기", () => window.open(app.boardUrl(), "_blank", "noopener"), "ghost small"))
    ] : null);
}
