// 채널 설정 (관리자): 기본 규칙, 맵, 방송 화면

import * as store from "./store.js";
import { boardPanel } from "./broadcast.js";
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
      maps.map((map, i) => h("div", { class: "k-row k-map-edit" },
        h("input", { type: "checkbox", checked: map.active !== false, title: "사용", "aria-label": `${map.name} 사용`, onchange: (e) => { map.active = e.target.checked; saveMaps(maps); } }),
        h("input", { class: "k-grow", value: map.name, maxlength: "20", "aria-label": "맵 이름", "data-keep": `map-${map.id}`,
          onchange: (e) => { if (e.target.value.trim()) { map.name = e.target.value.trim(); saveMaps(maps); } } }),
        h("span", { class: `k-group ${map.group}` }, GROUP_LABEL[map.group]),
        button("↑", () => { [maps[i - 1], maps[i]] = [maps[i], maps[i - 1]]; saveMaps(maps); }, "ghost small", { disabled: i === 0, title: "위로" }),
        used(map.id) ? h("small", { class: "muted" }, "사용 이력") : button("✕", () => saveMaps(maps.filter((m) => m !== map)), "ghost small", { title: "삭제" }))),
      h("div", { class: "k-row" }, name, group, button("추가", add, "small")));
  }

  function render() {
    if (!app.isManager) return h("p", { class: "k-empty" }, "관리자만 볼 수 있습니다.");
    if (!app.ready) return h("p", { class: "k-empty hn-wait" }, "불러오는 중입니다…");
    if (!rules || !dirty) rules = clone(app.settings.rules);
    const save = button("기본 규칙 저장", async () => {
      if (await run(() => store.saveSettings({ rules }), "저장했습니다.")) { dirty = false; store.log("채널 기본 규칙 변경"); screen.redraw(); }
    }, "primary", { disabled: !dirty });
    // 위: 기본 규칙 두 묶음과 저장, 아래: 맵 목록과 방송 화면.
    return h("div", { class: "k-settings-page" },
      h("div", { class: "k-section-head" },
        h("h3", {}, "회차 기본 규칙"),
        save),
      rulesForm(rules, () => { dirty = true; save.disabled = false; }),
      h("div", { class: "k-settings-grid" }, mapsPanel(), boardPanel(app)),
      h("div", { class: "k-foot" }, button("활동 기록 보기", () => showLogs(app), "ghost")));
  }

  const screen = liveView(root, render);
  return { update: screen.update, destroy: screen.destroy };
}
