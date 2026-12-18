// 전체 팀 보기: 진행 중인 회차의 팀 구성과 점수·순위를 카드로 모아 본다.

import { MODE_LABEL, normalizeName, rankTeams } from "./calc.js";
import { button, h, liveView } from "./ui.js";

export function teamsView(app, root) {
  let find = "";
  let order = "number";

  function render() {
    if (!app.ready) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");
    const active = app.match(app.state.activeMatchId);
    if (active?.status !== "active") return h("p", { class: "k-empty" }, "진행 중인 회차가 없습니다.");
    const teams = app.teams(active.id);
    if (!teams) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");

    const myPid = app.myPid();
    const query = normalizeName(find);
    const count = teams.reduce((sum, team) => sum + team.players.filter(Boolean).length, 0);
    const found = (team) => Boolean(query) && [team.name, ...team.players.filter(Boolean).map((p) => p.name)].some((name) => normalizeName(name).includes(query));
    const isMine = (team) => Boolean(myPid) && team.players.some((p) => p?.pid === myPid);

    // 팀 번호는 처음 만든 순서 그대로 두고, 보는 순서만 바꾼다. 내 팀은 맨 앞에 한 번만 나온다.
    const ranked = new Map(rankTeams(teams, active.rules).map((row) => [row.team.id, row]));
    const rows = teams.map((team, index) => ({ ...ranked.get(team.id), number: index + 1 }))
      .sort((a, b) => Number(isMine(b.team)) - Number(isMine(a.team))
        || (order === "rank" ? (a.rank ?? 999) - (b.rank ?? 999) : 0) || a.number - b.number);

    const card = ({ team, score, rank, number }) => {
      const mine = isMine(team);
      const out = team.state === "surrendered";
      const openable = app.isManager || mine;
      const width = Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100));
      return h("li", { class: `k-squad ${mine ? "me" : ""} ${out ? "out" : ""} ${found(team) ? "hit" : ""}` },
        h("header", {},
          h("i", {}, `${number}팀`),
          h("b", { title: team.name }, team.name),
          mine ? h("span", { class: "k-chip me" }, "내 팀") : null,
          h("strong", { class: `p${rank}` }, out ? "서렌" : `${rank}위`)),
        h("ul", {}, team.players.filter(Boolean).map((p) => h("li", {},
          h("span", {}, p.name, p.pid === myPid ? " (나)" : ""),
          h("small", {}, p.tierName || "미배정")))),
        h("div", { class: "k-squad-result" },
          h("div", { class: "k-squad-score" },
            h("b", {}, `${score.score}점`), score.open ? null : h("span", {}, `/ ${score.target}점`),
            score.open ? null : h("em", {}, out ? "" : score.reached ? "🎯 달성" : `${score.remain}점 남음`)),
          score.open ? null : h("span", { class: "k-bar" }, h("i", { style: `width:${width}%` }))),
        openable ? button(mine ? "시트 열기" : "시트 보기", () => app.go(`sheet/${active.id}/${team.id}`), mine ? "" : "ghost") : null);
    };

    const sortButton = (id, label) => button(label, () => { order = id; screen.redraw(); }, order === id ? "on" : "");
    return h("section", {},
      h("div", { class: "k-toolbar" },
        h("h2", {}, `${active.title} 팀`),
        h("span", { class: "muted" }, `${teams.length}팀 · ${count}명 · ${MODE_LABEL[active.rules.mode]}`),
        h("span", { class: "k-grow" }),
        h("div", { class: "k-seg" }, sortButton("number", "팀 번호 순"), sortButton("rank", "순위 순")),
        h("input", { type: "search", class: "k-find", placeholder: "닉네임 찾기", "aria-label": "닉네임 찾기", value: find, "data-keep": "find",
          oninput: (e) => { find = e.target.value; screen.redraw(); } })),
      h("ul", { class: "k-squads" }, rows.map(card)));
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
