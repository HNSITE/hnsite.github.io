// 킬내기 홈: 진행 회차, 내 팀 바로가기, 실시간 순위

import * as store from "./store.js";
import { MODE_LABEL, STATUS_LABEL, rankTeams } from "./calc.js";
import { ruleList } from "./forms.js";
import { askText, button, dateText, h, liveView, rankTable, run } from "./ui.js";

export async function createNewMatch(app) {
  const count = app.matches.length + 1;
  const title = await askText("새 회차", "회차 이름을 정해 주세요. 규칙은 채널 기본값을 복사합니다.", { value: `${count}회차`, confirm: "만들기" });
  if (title === null) return;
  const mid = await run(() => store.createMatch(title, app.settingsRaw));
  if (mid) app.go(`setup/${mid}`);
}

export function homeView(app, root) {
  function render() {
    if (!app.ready) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");
    const active = app.match(app.state.activeMatchId);
    const drafts = app.matches.filter((m) => m.status === "draft").sort((a, b) => b.createdAt - a.createdAt);
    const ended = app.matches.filter((m) => m.status === "ended").sort((a, b) => b.endedAt - a.endedAt);
    const out = [];

    // 진행 중일 때는 왼쪽에 순위, 오른쪽에 내 팀·규칙·바로가기를 둔다.
    let live = null;
    if (active?.status === "active") {
      const teams = app.teams(active.id);
      const myPid = app.myPid();
      const mine = teams?.find((t) => t.players.some((p) => p?.pid === myPid));
      const ranked = teams ? rankTeams(teams, active.rules) : [];
      const myRow = ranked.find((row) => row.team.id === mine?.id);
      const open = (tid) => app.go(`sheet/${active.id}/${tid}`);
      const leaders = ranked.filter((row) => row.team.state !== "surrendered").slice(0, 3);
      live = {
        main: [
          leaders.length ? h("ol", { class: "k-leaders" }, leaders.map(({ team, score, rank }) => h("li", { class: `p${rank} ${team.id === mine?.id ? "me" : ""}` },
            h("span", {}, rank === 1 ? "🏆 1위" : `${rank}위`, team.id === mine?.id ? h("em", {}, "내 팀") : null),
            h("b", {}, team.name),
            h("small", {}, team.players.filter(Boolean).map((p) => p.name).join(" · ")),
            h("p", {}, h("strong", {}, score.score), ` / ${score.target}점`),
            h("span", { class: "k-bar" }, h("i", { style: `width:${Math.max(0, Math.min(100, (score.score / (score.target || 1)) * 100))}%` })),
            h("small", {}, score.reached ? "🎯 목표 달성" : `목표까지 ${score.remain}점`)))) : null,
          h("section", { class: "panel" },
            h("h3", {}, "실시간 순위"),
            teams ? rankTable(ranked, { mine: mine?.id, onPick: app.isManager ? open : null }) : h("p", { class: "k-empty hn-wait-inline" }, "불러오는 중입니다…"))
        ],
        side: [
          h("section", { class: "k-hero k-live-mine" },
            h("span", { class: "k-chip live" }, "● 진행 중"),
            h("h2", {}, active.title),
            mine
              ? [
                h("div", { class: "k-hero-team" },
                  h("small", {}, mine.name),
                  h("b", {}, `${myRow.score.score} / ${myRow.score.target}점`),
                  h("small", {}, mine.state === "surrendered" ? "서렌" : `${myRow.rank}위 · ${myRow.score.pct.toFixed(2)}%`)),
                button("내 팀 시트 열기 ›", () => open(mine.id), "primary big wide")
              ]
              : app.isManager && teams?.length
                ? button("팀 시트 열기 ›", () => open(teams[0].id), "primary big wide")
                : h("p", {}, app.myPid() ? "이번 회차에 참가하지 않아 순위만 볼 수 있습니다." : "관리자가 내 계정을 참가자 닉네임에 연결하면 내 팀 시트를 쓸 수 있습니다."),
            h("div", { class: "k-live-links" },
              button("전체 팀 보기 ›", () => app.go("teams"), "ghost"),
              app.isManager ? button("경기 운영 ›", () => app.go("operate"), "ghost") : null,
              app.isManager ? button("+ 다음 회차 준비", () => createNewMatch(app), "ghost") : null)),
          h("section", { class: "panel" }, h("h3", {}, "이번 경기 규칙"), ruleList(active.rules))
        ]
      };
    } else {
      const empty = !Object.keys(app.roster).length;
      const steps = [["참가자 고르기", "명단에서 오늘 할 사람을 체크"], ["팀 짜기", "티어에 맞춰 자동 또는 직접"], ["경기 시작", "팀마다 점수 시트가 생김"], ["점수 입력", "순위가 바로 갱신됨"]];
      out.push(h("section", { class: "k-hero k-idle" },
        h("div", {}, h("h2", {}, "진행 중인 회차가 없습니다"),
          h("p", {}, app.isManager ? "명단과 티어를 정해 두면 회차를 1분이면 만들 수 있습니다." : "관리자가 회차를 시작하면 여기에 내 팀 시트와 순위가 나타납니다.")),
        app.isManager ? button("+ 새 회차 만들기", () => createNewMatch(app), "primary big") : null,
        h("ol", { class: "k-flow" }, steps.map(([title, text], index) => h("li", {}, h("i", {}, index + 1), h("b", {}, title), h("small", {}, text))))));
      if (app.isManager && empty) {
        out.push(h("section", { class: "panel" },
          h("h3", {}, "처음이라면 이 순서로"),
          h("ol", { class: "k-guide" },
            h("li", {}, button("명단·티어", () => app.go("roster"), "ghost small"), " 티어를 만들고 닉네임을 붙여넣습니다."),
            h("li", {}, button("설정", () => app.go("settings"), "ghost small"), " 치킨·봇 점수 같은 기본 규칙을 정합니다."),
            h("li", {}, "‘새 회차 만들기’에서 참가자를 고르고 팀을 짠 뒤 시작합니다."))));
      }
    }

    const lower = [];
    if (app.isManager && drafts.length) {
      lower.push(h("section", { class: "panel" },
        h("h3", {}, "준비 중인 회차"),
        drafts.map((m) => h("button", { type: "button", class: "k-item", onclick: () => app.go(`setup/${m.id}`) },
          h("b", {}, m.title), h("span", {}, `${MODE_LABEL[m.rules.mode]} · 참가 ${m.candidates?.length || 0}명 · ${m.teams?.length || 0}팀`), h("em", {}, "이어서 준비 ›")))));
    }

    if (ended.length) {
      lower.push(h("section", { class: "panel" },
        h("div", { class: "k-title-row" }, h("h3", {}, "최근 결과"), button("전체 기록 ›", () => app.go("record"), "ghost")),
        ended.slice(0, 5).map((m) => h("button", { type: "button", class: "k-item", onclick: () => app.go(`match/${m.id}`) },
          h("b", {}, m.title),
          h("span", {}, `🏆 ${m.result?.teams.filter((t) => t.rank === 1).map((t) => t.name).join(", ") || "우승 없음"}`),
          h("em", {}, `${STATUS_LABEL[m.status]} · ${dateText(m.endedAt)}`)))));
    }
    if (live) return h("div", { class: "k-live k-playing" }, h("div", { class: "k-live-main" }, live.main), h("aside", { class: "k-live-side" }, live.side, lower));
    if (lower.length) out.push(h("div", { class: `k-split${lower.length > 1 ? "" : " one"}` }, lower));
    return out;
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
