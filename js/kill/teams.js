// 전체 팀 보기: 진행 중인 회차의 팀 구성을 한 화면에 모아 본다.

import { MODE_LABEL, autoTeamName, normalizeName } from "./calc.js";
import { h, liveView } from "./ui.js";

export function teamsView(app, root) {
  let find = "";

  function render() {
    if (!app.ready) return h("p", { class: "k-empty" }, "불러오는 중입니다…");
    const active = app.match(app.state.activeMatchId);
    if (active?.status !== "active") return h("p", { class: "k-empty" }, "진행 중인 회차가 없습니다. 회차가 시작되면 팀 구성을 볼 수 있습니다.");
    const teams = app.teams(active.id);
    if (!teams) return h("p", { class: "k-empty" }, "불러오는 중입니다…");

    const myPid = app.myPid();
    const query = normalizeName(find);
    const mine = myPid ? teams.findIndex((team) => team.players.some((p) => p?.pid === myPid)) : -1;
    const count = teams.reduce((sum, team) => sum + team.players.filter(Boolean).length, 0);

    const found = (team) => Boolean(query) && [team.name, ...team.players.filter(Boolean).map((p) => p.name)].some((name) => normalizeName(name).includes(query));

    // 내 팀은 맨 위에 따로 크게 보여 준다.
    const myCard = () => {
      const team = teams[mine];
      return h("div", { class: `k-mine ${found(team) ? "hit" : ""}`, role: "group", "aria-label": "내 팀" },
        h("b", {}, `${mine + 1}팀`),
        h("span", {}, team.players.filter(Boolean).map((p) => `${p.name}${p.pid === myPid ? " (나)" : ""}`).join(" · ")),
        h("small", {}, team.state === "surrendered" ? "내 팀 · 서렌" : "내 팀"));
    };

    const card = (team, index) => {
      const players = team.players.filter(Boolean);
      return h("li", { class: `k-roll ${index === mine ? "me" : ""} ${found(team) ? "hit" : ""}` },
        h("i", {}, index + 1),
        h("div", {},
          team.name === autoTeamName(team.players) ? null : h("small", {}, team.name),
          players.map((p) => h("span", { title: p.name }, p.name, p.pid === myPid ? " (나)" : ""))),
        team.state === "surrendered" ? h("em", {}, "서렌") : null);
    };

    return h("section", { class: "panel" },
      h("div", { class: "k-title-row" },
        h("h3", {}, `${active.title} 팀`),
        h("small", { class: "muted" }, `${teams.length}팀 · ${count}명 · ${MODE_LABEL[active.rules.mode]}`)),
      h("input", { type: "search", class: "k-find wide", placeholder: "닉네임 찾기", "aria-label": "닉네임 찾기", value: find, "data-keep": "find",
        oninput: (e) => { find = e.target.value; screen.redraw(); } }),
      mine >= 0 ? myCard() : null,
      h("ul", { class: "k-rolls" }, teams.map(card)));
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
