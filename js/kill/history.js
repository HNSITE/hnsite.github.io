// 기록: 지난 회차, 결과 상세, 개인 전적, CSV

import * as store from "./store.js";
import {
  GROUP_LABEL, MODE_LABEL, STATUS_LABEL, careerStats, csvText, groupOfRound, kdText, normalizeName, num, rankTeams, ratio, roundScore
} from "./calc.js";
import { ruleList, rulesSummary } from "./forms.js";
import { askText, button, dateText, download, h, liveView, modal, rankTable, run, showConfirm } from "./ui.js";
import { rowDeleteButton } from "./round-actions.js";
import { unlockLabel } from "../plan.js";

// Pro보다 낮은 등급은 끝난 회차 중 최근 몇 개만 보인다. 나머지는 지우지 않고 가리기만 한다.
function visibleMatches(app) {
  const max = app.plan.limits.historyMatches;
  if (!Number.isFinite(max)) return app.matches;
  const keep = new Set(app.matches.filter((m) => m.status === "ended")
    .sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0)).slice(0, max).map((m) => m.id));
  return app.matches.filter((m) => m.status !== "ended" || keep.has(m.id));
}

const myTeamIn = (app, match) => {
  const pid = app.myPid();
  return pid && match.result?.teams.find((t) => t.players.some((p) => p.pid === pid));
};

async function exportMatch(app, match) {
  const teams = app.teams(match.id);
  if (!teams) return;
  const rows = [["회차", match.title], ["날짜", dateText(match.startedAt)], ["규칙", rulesSummary(match.rules)], []];
  rows.push(["순위", "팀", "점수", "기준", "목표", "달성률(%)", "경기", "치킨", "킬", "순수 킬"]);
  const ranked = rankTeams(teams, match.rules);
  for (const { team, score, rank } of ranked) {
    rows.push([rank ?? "서렌", team.name, score.score, score.base, score.target, Number(score.pct.toFixed(2)), score.rounds, score.chickens, score.kills, score.pureKills]);
  }
  const pid = app.myPid();
  const readable = teams.filter((t) => app.isManager || t.players.some((p) => p?.pid === pid));
  const mapName = (id) => match.maps.find((m) => m.id === id)?.name || id || "";
  for (const team of readable) {
    const rounds = await store.readSheet(match.id, team.id, team.gen);
    const score = ranked.find((r) => r.team.id === team.id).score;
    const players = team.players.filter(Boolean);
    rows.push([], [team.name, `최소 보정 ${score.extra}`, `가점 ${score.bonus}`, `패널티 ${score.penalty}`, `합계 ${score.score}`]);
    rows.push(["라운드", "그룹", "맵", ...players.flatMap((p) => [`${p.name} 킬`, `${p.name} 딜`, `${p.name} 사망`]), "치킨", "봇킬", "점수", "집계"]);
    for (const n of Object.keys(rounds).map(Number).sort((a, b) => a - b)) {
      const round = rounds[n];
      const group = groupOfRound(match.rules.rotation, n);
      const cells = team.players.flatMap((p, i) => (p ? [round.p?.[i]?.k ?? "", round.p?.[i]?.d ?? "", round.p?.[i]?.x ? 1 : 0] : []));
      rows.push([n, GROUP_LABEL[group], mapName(round.m), ...cells, round.c ? 1 : 0, round.b ?? "",
        round.m ? roundScore(round, team.players, match.rules, group).total : "", round.m ? "반영" : "제외(맵 미선택)"]);
    }
  }
  download(`${match.title}.csv`, csvText(rows));
}

export function matchView(app, root, { matchId }) {
  function render() {
    const match = app.match(matchId);
    if (!match || match.status === "draft" || (match.status === "deleted" && !app.isManager)) {
      return h("p", { class: app.ready ? "k-empty" : "k-empty hn-wait" }, app.ready ? "볼 수 없는 회차입니다." : "불러오는 중입니다…");
    }
    if (!visibleMatches(app).includes(match)) return h("p", { class: "k-empty" }, `🔒 ${unlockLabel(app.plan, "historyMatches")} 채널에서 볼 수 있는 회차입니다.`);
    const teams = app.teams(matchId);
    if (!teams) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");
    const ranked = rankTeams(teams, match.rules);
    const pid = app.myPid();
    const mine = teams.find((t) => t.players.some((p) => p?.pid === pid));
    const winners = match.result?.teams.filter((t) => t.rank === 1);

    const people = (match.result?.teams.flatMap((t) => t.players.map((p) => ({ ...p, team: t }))) || [])
      .sort((a, b) => num(b.kills) - num(a.kills) || num(b.damage) - num(a.damage));
    // 가장 잘한 사람을 먼저 보여 준다. 기록이 0이면 칸을 만들지 않는다.
    const best = (label, value, unit) => {
      const top = [...people].sort((a, b) => value(b) - value(a))[0];
      return top && value(top) > 0 ? h("div", {}, h("small", {}, label), h("b", {}, top.name), h("span", {}, `${value(top).toLocaleString("ko-KR")}${unit}`)) : null;
    };
    const awards = [best("최다 킬", (p) => num(p.kills), "킬"), best("최고 딜", (p) => num(p.damage), "딜"), best("한 판 최다 킬", (p) => num(p.maxKills), "킬")].filter(Boolean);
    const date = (ms) => (ms ? dateText(ms) : "—");

    return h("div", { class: "k-live k-result" },
      h("div", { class: "k-live-main" },
        winners ? h("section", { class: "panel" }, winners.length
          ? h("div", { class: "home-podium k-podium" }, [2, 1, 3].map((place) => {
            const list = match.result.teams.filter((t) => t.rank === place);
            return h("div", { class: `place p${place}` },
              h("span", {}, place === 1 ? "🏆 1위" : `${place}위`),
              h("b", {}, list.map((t) => t.name).join(", ") || "—"),
              h("small", {}, list[0] ? `${list[0].score}점` : ""));
          }))
          : h("p", { class: "k-winner" }, "우승 팀 없음"),
        awards.length ? h("div", { class: "k-awards" }, awards) : null) : null,
        h("section", { class: "panel" }, h("h3", {}, "순위"),
          rankTable(ranked, { mine: mine?.id, onPick: app.isManager ? (tid) => app.go(`sheet/${matchId}/${tid}`) : null })),
        match.result ? h("section", { class: "panel" }, h("h3", {}, "개인 기록"),
          h("div", { class: "k-scroll" }, h("table", { class: "k-table" },
            h("thead", {}, h("tr", {}, ["닉네임", "팀", "티어", "킬", "딜", "사망", "K/D"].map((x) => h("th", {}, x)))),
            h("tbody", {}, people.map((p) => h("tr", { class: p.pid === pid ? "mine" : "" },
              h("td", { class: "name" }, p.name), h("td", {}, p.team.name), h("td", {}, p.tierName),
              [p.kills, p.damage, p.deaths, kdText(p.kills, p.deaths, p.team.rounds)].map((v) => h("td", { class: "num" }, v ?? "—")))))))) : null),
      h("aside", { class: "k-live-side" },
        h("section", { class: "panel" },
          h("div", { class: "k-title-row" }, h("h2", {}, match.title), h("span", { class: "k-chip" }, STATUS_LABEL[match.status])),
          ruleList(match.rules, [["시작", date(match.startedAt)], ["종료", date(match.endedAt)]])),
        h("section", { class: "panel k-actions" },
          button("CSV 내려받기 (엑셀)", () => run(() => exportMatch(app, match)), "ghost wide"),
          mine ? button("내 팀 시트", () => app.go(`sheet/${matchId}/${mine.id}`), "ghost wide") : null,
          app.isManager ? [
            button("이름 변경", async () => {
              const title = await askText("회차 이름 변경", "전적에는 영향이 없습니다.", { value: match.title });
              if (title !== null) await run(() => store.renameMatch(matchId, title), "바꿨습니다.");
            }, "ghost wide"),
            match.status === "ended" ? button("재개", async () => {
              const reason = await askText("회차 재개", "재개하면 이 회차는 전적에서 빠졌다가 다시 종료할 때 반영됩니다. 사유를 입력해 주세요.", { confirm: "재개" });
              if (reason !== null && await run(() => store.reopenMatch(matchId, reason), "재개했습니다.")) app.go("operate");
            }, "ghost wide") : null,
            match.status === "deleted"
              ? button("복구", () => run(() => store.restoreMatch(matchId), "복구했습니다."), "wide")
              : match.status === "ended" ? button("삭제", async () => {
                const reason = await askText("회차 삭제", "전적에서 빠집니다. 관리자는 복구할 수 있습니다.", { confirm: "삭제" });
                if (reason !== null && await run(() => store.deleteMatch(matchId, reason), "삭제했습니다.")) app.go("record");
              }, "ghost out wide") : null
          ] : null)));
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}

const PERIODS = [["all", "전체", 0], ["7", "7일", 7], ["30", "30일", 30], ["90", "90일", 90]];
const COLUMNS = [
  ["name", "닉네임"], ["played", "참가"], ["wins", "우승"], ["winRate", "우승률(%)"],["avgRank", "평균 순위"], ["rounds", "경기"],
  ["kills", "킬"], ["avgKill", "평균 킬"], ["maxKills", "최고 킬"], ["avgDamage", "평균 딜"], ["kd", "K/D"], ["chickens", "치킨"], ["surrenders", "서렌"]
];

export function recordView(app, root) {
  let tab = sessionStorage.getItem("killRecordTab") || "matches";
  let search = "";
  let period = "all";
  let mode = "all";
  let sort = "kills";

  function matchesList() {
    const query = normalizeName(search);
    const names = (m) => (m.result?.teams || []).flatMap((t) => [t.name, ...t.players.map((p) => p.name)]);
    const wanted = visibleMatches(app)
      .filter((m) => mode === "all" || m.rules.mode === mode)
      .filter((m) => !query || [m.title, ...names(m)].some((x) => normalizeName(x).includes(query)));
    const running = wanted.filter((m) => m.status === "active");
    const past = wanted
      .filter((m) => m.status === "ended" || (app.isManager && m.status === "deleted"))
      .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));

    const pastCard = (m) => {
      const mine = myTeamIn(app, m);
      const winners = m.result?.teams.filter((t) => t.rank === 1).map((t) => t.name).join(", ");
      const champions = (m.result?.teams || []).filter((t) => t.rank === 1).flatMap((t) => t.players.map((p) => p.name)).join(" · ");
      const card = h("button", { type: "button", class: `k-past ${m.status}`, onclick: () => app.go(`match/${m.id}`) },
        h("em", {}, `${MODE_LABEL[m.rules.mode]} · ${dateText(m.startedAt || m.endedAt)}`),
        h("b", {}, m.title),
        h("span", {}, m.status === "ended" ? `🏆 ${winners || "우승 팀 없음"}` : STATUS_LABEL[m.status], champions ? h("i", {}, champions) : null),
        h("small", {}, mine ? `내 팀 ${mine.name} · ${mine.rank ? `${mine.rank}위` : "서렌"} · ${mine.score}점` : m.result ? `${m.result.teams.length}팀 참가` : ""));
      // 관리자는 목록에서 바로 지울 수 있다.
      return app.isManager && m.status === "ended" ? h("div", { class: "k-past-row" }, card, rowDeleteButton(m)) : card;
    };

    // 지난 회차 전체를 한눈에: 몇 번 했는지, 누가 많이 이겼는지, 최근 우승은 누구인지.
    const ended = past.filter((m) => m.status === "ended");
    const hidden = app.matches.filter((m) => m.status === "ended").length - visibleMatches(app).filter((m) => m.status === "ended").length;
    const champion = careerStats(ended).filter((row) => row.wins).sort((a, b) => b.wins - a.wins || b.kills - a.kills)[0];
    const latest = ended.find((m) => m.result?.teams.some((t) => t.rank === 1));
    const tile = (label, value, note) => h("div", {}, h("dt", {}, label), h("dd", {}, value, h("small", {}, note)));

    return [
      ended.length ? h("dl", { class: "k-tiles" },
        tile("지난 회차", `${ended.length}회`, `참가한 사람 ${careerStats(ended).length}명`),
        tile("최다 우승", champion ? app.roster[champion.pid]?.name || champion.name : "—", champion ? `${champion.wins}번 우승` : ""),
        tile("최근 우승", latest ? latest.result.teams.filter((t) => t.rank === 1).map((t) => t.name).join(", ") : "—", latest ? latest.title : "")) : null,
      running.map((m) => h("div", { class: "k-running" },
        h("span", { class: "k-chip live" }, "● 진행 중"),
        h("b", {}, m.title),
        h("small", {}, `${MODE_LABEL[m.rules.mode]} · ${dateText(m.startedAt)} 시작`),
        button("경기 현황 보기", () => app.go("home")))),
      h("h3", {}, `지난 회차 ${past.length}개`, hidden ? h("span", { class: "k-chip lock" }, `🔒 이전 ${hidden}회차는 ${unlockLabel(app.plan, "historyMatches")}`) : null),
      past.length ? h("div", { class: "k-records" }, past.map(pastCard)) : h("p", { class: "k-empty" }, query || mode !== "all" ? "조건에 맞는 회차가 없습니다." : "종료한 회차가 없습니다.")
    ];
  }

  function statsRows() {
    const days = PERIODS.find(([id]) => id === period)[2];
    const since = days ? Date.now() - days * 86400000 : 0;
    const list = visibleMatches(app).filter((m) => (mode === "all" || m.rules.mode === mode) && (m.endedAt || 0) >= since);
    const query = normalizeName(search);
    return careerStats(list).map((row) => ({
      ...row,
      name: app.roster[row.pid]?.name || row.name,
      winRate: ratio(row.wins, row.played, 100),
      avgRank: ratio(row.rankSum, row.rankCount),
      avgKill: ratio(row.kills, row.rounds),
      avgDamage: ratio(row.damage, row.rounds),
      kd: kdText(row.kills, row.deaths, row.rounds),
      kdValue: row.rounds ? row.kills / Math.max(1, row.deaths) : -1
    })).filter((row) => !query || normalizeName(row.name).includes(query));
  }

  function detail(row) {
    const list = visibleMatches(app).filter((m) => m.status === "ended").sort((a, b) => b.endedAt - a.endedAt)
      .map((m) => {
        const team = m.result.teams.find((t) => t.players.some((p) => p.pid === row.pid));
        return team && { m, team, p: team.players.find((p) => p.pid === row.pid) };
      }).filter(Boolean);
    const best = Math.max(1, ...list.slice(0, 20).map((x) => x.p.kills));
    const stat = (label, value, note) => h("div", {}, h("dt", {}, label), h("dd", {}, value, note ? h("small", {}, note) : null));
    modal({
      title: `${row.name} 전적`, size: "xwide",
      body: [
        h("dl", { class: "k-tiles four compact" },
          stat("참가", `${row.played}회`, `우승 ${row.wins}회 (${row.winRate}%)`),
          stat("K/D", row.kd, `킬 ${row.kills} · 사망 ${row.deaths}`),
          stat("평균 딜", row.avgDamage, `최고 ${row.maxDamage}`),
          stat("경기", `${row.rounds}판`, `치킨율 ${ratio(row.chickens, row.rounds, 100)}%`),
          stat("평균 순위", row.avgRank, `목표 달성 ${row.reached}회`),
          stat("평균 킬", row.avgKill, `최고 ${row.maxKills}킬`),
          stat("생존", `${row.rounds - row.deaths}회`, `${ratio(row.rounds - row.deaths, row.rounds, 100)}%`),
          stat("서렌", `${row.surrenders}회`)),
        h("h4", {}, "최근 회차 킬"),
        h("div", { class: "k-chart" }, list.slice(0, 20).reverse().map((x) => h("div", { title: `${x.m.title}: ${x.p.kills}킬` },
          h("small", {}, x.p.kills), h("i", { style: `height:${(x.p.kills / best) * 90 + 2}px` })))),
        h("div", { class: "k-scroll" }, h("table", { class: "k-table" },
          h("thead", {}, h("tr", {}, ["회차", "팀", "순위", "티어", "경기", "킬", "딜", "사망"].map((x) => h("th", {}, x)))),
          h("tbody", {}, list.map(({ m, team, p }) => h("tr", {},
            h("td", {}, m.title), h("td", {}, team.name), h("td", {}, team.rank ?? "서렌"), h("td", {}, p.tierName),
            [team.rounds, p.kills, p.damage, p.deaths].map((v) => h("td", { class: "num" }, v)))))))
      ]
    });
  }

  function statsTable() {
    const rows = statsRows();
    if (!rows.length) return h("p", { class: "k-empty" }, "종료한 회차가 있으면 전적이 쌓입니다.");
    const value = (row) => (sort === "name" ? row.name : sort === "kd" ? row.kdValue : row[sort] === "—" ? -1 : Number(row[sort]));
    rows.sort((a, b) => (sort === "name" ? value(a).localeCompare(value(b), "ko") : sort === "avgRank" ? (value(a) < 0) - (value(b) < 0) || value(a) - value(b) : value(b) - value(a)));
    const leader = (label, score, text) => {
      const top = [...rows].sort((a, b) => score(b) - score(a))[0];
      return top && score(top) > 0 ? h("div", {}, h("dt", {}, label), h("dd", {}, h("button", { type: "button", class: "k-link", onclick: () => detail(top) }, top.name), h("small", {}, text(top)))) : null;
    };
    const max = app.plan.limits.historyMatches;
    const total = app.matches.filter((m) => m.status === "ended").length;
    return [
      Number.isFinite(max) && total > max ? h("span", { class: "k-chip lock" }, `🔒 최근 ${max}회차 기준`) : null,
      h("dl", { class: "k-tiles four" },
        leader("최다 우승", (r) => r.wins, (r) => `${r.wins}번 · 우승률 ${r.winRate}%`),
        leader("최다 킬", (r) => r.kills, (r) => `${r.kills}킬`),
        leader("평균 딜", (r) => (r.rounds ? r.damage / r.rounds : 0), (r) => `${r.avgDamage}`),
        leader("K/D", (r) => r.kdValue, (r) => `${r.kd}`)),
      h("div", { class: "k-scroll" }, h("table", { class: "k-table" },
        h("thead", {}, h("tr", {}, COLUMNS.map(([id, label]) => h("th", {}, h("button", { type: "button", class: `k-sort ${sort === id ? "on" : ""}`, onclick: () => { sort = id; screen.redraw(); } }, label))))),
        h("tbody", {}, rows.map((row) => h("tr", { class: row.pid === app.myPid() ? "mine" : "" }, COLUMNS.map(([id]) => h("td", { class: id === "name" ? "name" : "num" },
          id === "name" ? h("button", { type: "button", class: "k-link", onclick: () => detail(row) }, row.name) : row[id]))))))),
      button("CSV 내려받기", () => download("개인전적.csv", csvText([COLUMNS.map(([, l]) => l), ...rows.map((r) => COLUMNS.map(([id]) => r[id]))])), "ghost")
    ];
  }

  function render() {
    if (!app.ready) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");
    const seg = (options, current, set) => h("div", { class: "k-seg" }, options.map(([id, label]) => button(label, () => { set(id); screen.redraw(); }, current === id ? "on" : "")));
    return h("section", { class: "panel" },
      h("div", { class: "k-toolbar" },
        seg([["matches", "지난 회차"], ["stats", "개인 전적"]], tab, (v) => { tab = v; sessionStorage.setItem("killRecordTab", v); }),
        h("input", { type: "search", class: "k-grow", placeholder: "회차명·팀·닉네임 검색", value: search, "data-keep": "record-search", oninput: (e) => { search = e.target.value; screen.redraw(); } }),
        seg([["all", "전체"], ["duo", "듀오"], ["squad", "스쿼드"]], mode, (v) => { mode = v; }),
        tab === "stats" ? seg(PERIODS, period, (v) => { period = v; }) : null),
      tab === "matches" ? matchesList() : statsTable());
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
