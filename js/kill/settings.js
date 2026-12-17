// 채널 설정 (관리자): 기본 규칙, 맵, 방송 화면

import * as store from "./store.js";
import { GROUP_LABEL, newId, normalizeName } from "./calc.js";
import { rulesForm } from "./forms.js";
import { showLogs } from "./operate.js";
import { button, h, liveView, run, toast } from "./ui.js";

const clone = (value) => JSON.parse(JSON.stringify(value));

export function settingsView(app, root) {
  let rules = null;
  let dirty = false;

  async function saveMaps(maps) {
    if (await run(() => store.saveSettings({ maps }), "저장했습니다.")) store.log("맵 설정 변경", maps.map((m) => m.name).join(", "));
  }

  const used = (id) => app.matches.some((m) => m.status !== "draft" && m.maps?.some((x) => x.id === id));

  function mapsPanel() {
    const maps = clone(app.settings.maps);
    const name = h("input", { maxlength: "20", placeholder: "새 맵 이름", "data-keep": "map-name" });
    const group = h("select", {}, Object.entries(GROUP_LABEL).map(([id, label]) => h("option", { value: id }, label)));
    const add = () => {
      const value = name.value.trim();
      if (!value) return;
      if (maps.some((m) => normalizeName(m.name) === normalizeName(value))) return toast("같은 이름의 맵이 있습니다.", "error");
      name.value = "";
      saveMaps([...maps, { id: newId("map"), name: value, group: group.value, active: true }]);
    };
    name.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) add(); });
    return h("section", { class: "panel" },
      h("h3", {}, "맵 목록"),
      h("p", { class: "muted" }, "새 회차부터 적용됩니다. 진행 중인 회차의 맵은 ‘경기 운영’에서 바꿉니다."),
      maps.map((map, i) => h("div", { class: "k-row k-map-edit" },
        h("input", { type: "checkbox", checked: map.active !== false, title: "사용", "aria-label": `${map.name} 사용`, onchange: (e) => { map.active = e.target.checked; saveMaps(maps); } }),
        h("input", { class: "k-grow", value: map.name, maxlength: "20", "aria-label": "맵 이름", "data-keep": `map-${map.id}`,
          onchange: (e) => { if (e.target.value.trim()) { map.name = e.target.value.trim(); saveMaps(maps); } } }),
        h("span", { class: `k-group ${map.group}` }, GROUP_LABEL[map.group]),
        button("↑", () => { [maps[i - 1], maps[i]] = [maps[i], maps[i - 1]]; saveMaps(maps); }, "ghost small", { disabled: i === 0, title: "위로" }),
        used(map.id) ? h("small", { class: "muted" }, "사용 이력") : button("✕", () => saveMaps(maps.filter((m) => m !== map)), "ghost small", { title: "삭제" }))),
      h("div", { class: "k-row" }, name, group, button("추가", add, "small")));
  }

  function boardPanel() {
    const on = Boolean(app.publicDoc.enabled);
    const link = (label, query) => {
      const url = app.boardUrl(query);
      return h("div", { class: "k-row" },
        h("span", { class: "k-board-name" }, label),
        h("input", { class: "k-grow", readonly: true, value: url, "aria-label": `${label} 주소`, onclick: (e) => e.target.select() }),
        button("복사", async () => { try { await navigator.clipboard.writeText(url); toast("주소를 복사했습니다."); } catch { toast("주소를 직접 선택해 복사해 주세요.", "error"); } }, "ghost small"),
        button("열기", () => window.open(url, "_blank", "noopener"), "ghost small"));
    };
    return h("section", { class: "panel" },
      h("h3", {}, "방송 화면 (OBS · 시청자)"),
      h("label", { class: "k-check" },
        h("input", { type: "checkbox", checked: on, onchange: (e) => run(() => store.setPublicBoard({ enabled: e.target.checked }), e.target.checked ? "순위표를 공개했습니다." : "순위표를 비공개로 바꿨습니다.") }),
        h("span", {}, "로그인 없이 순위표 보기 허용", h("small", {}, "끄면 아래 주소가 모두 열리지 않습니다. 켜면 로그인 없이 팀 점수·선수 누적 기록·가감점 사유·처리자 이름까지 읽을 수 있습니다. 라운드별 시트와 이메일은 보이지 않습니다."))),
      on ? [
        link("팀 순위 (OBS 투명)", "&bg=clear"),
        link("팀 순위 세로", "&bg=clear&layout=narrow"),
        link("개인 킬 순위", "&view=player&metric=kills&bg=clear"),
        link("개인 딜 순위", "&view=player&metric=damage&bg=clear"),
        link("팀+개인 자동 전환 (15초)", "&view=rotate&sec=15&bg=clear"),
        link("시청자용 (배경 있음)", "")
      ] : null);
  }

  function render() {
    if (!app.isManager) return h("p", { class: "k-empty" }, "관리자만 볼 수 있습니다.");
    if (!app.ready) return h("p", { class: "k-empty" }, "불러오는 중입니다…");
    if (!rules || !dirty) rules = clone(app.settings.rules);
    const save = button("기본 규칙 저장", async () => {
      if (await run(() => store.saveSettings({ rules }), "저장했습니다.")) { dirty = false; store.log("채널 기본 규칙 변경"); screen.redraw(); }
    }, "primary", { disabled: !dirty });
    // 위: 기본 규칙 두 묶음과 저장, 아래: 맵 목록과 방송 화면.
    return h("div", { class: "k-settings-page" },
      h("div", { class: "k-section-head" },
        h("div", {}, h("h3", {}, "회차 기본 규칙"), h("p", { class: "muted" }, "새 회차를 만들 때 복사됩니다. 이미 만든 회차는 바뀌지 않습니다.")),
        save),
      rulesForm(rules, () => { dirty = true; save.disabled = false; }),
      h("div", { class: "k-settings-grid" }, mapsPanel(), boardPanel()),
      h("div", { class: "k-foot" }, button("활동 기록 보기", showLogs, "ghost")));
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
