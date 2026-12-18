// 규칙 입력 폼 (채널 기본값, 회차 준비, 진행 중 변경에서 함께 쓴다)

import { GROUP_LABEL, GROUP_SHORT, MODE_LABEL, parseCount } from "./calc.js";
import { button, field, h } from "./ui.js";

const PRESETS = [["배배사", "BR,BR,SN"], ["배사배사", "BR,SN,BR,SN"], ["배배사배배사", "BR,BR,SN,BR,BR,SN"]];

/**
 * rules 객체를 직접 고치고 바뀔 때마다 onChange를 부른다.
 * locked: 진행 중이면 경기 방식과 로테이션은 바꿀 수 없다.
 */
export function rulesForm(rules, onChange, { locked = false } = {}) {
  const root = h("div", { class: "k-rules" });
  const set = (key, value, redraw = false) => {
    rules[key] = value;
    onChange(key);
    if (redraw) draw();
  };

  const count = (label, key, hint) => field(label, h("input", {
    type: "number", min: "0", step: "1", inputmode: "numeric", value: rules[key], "data-keep": `rule-${key}`,
    onchange: (e) => {
      const value = parseCount(e.target.value);
      if (value === null || Number.isNaN(value)) e.target.value = rules[key];
      else set(key, value);
    }
  }), hint);

  const toggle = (label, key, hint) => h("label", { class: "k-check", ...(hint ? { title: hint } : {}) },
    h("input", { type: "checkbox", checked: rules[key], onchange: (e) => set(key, e.target.checked, true) }),
    h("span", {}, label));

  function draw() {
    const rotation = rules.rotation;
    // 조건에 따라 빠지는 항목이 있어 걸러낸다(그대로 넣으면 "null"이 글자로 보인다).
    root.replaceChildren(
      h("section", { class: "k-rule-sec score" }, ...[
        h("h3", {}, "방식과 점수"),
        h("div", { class: "k-field" }, h("span", {}, "경기 방식"),
          h("div", { class: "k-seg" }, Object.entries(MODE_LABEL).map(([id, label]) =>
            button(label, () => set("mode", id, true), rules.mode === id ? "on" : "", { disabled: locked })))),
        h("div", { class: "k-field" }, h("span", {}, "승부 방식"),
          h("div", { class: "k-seg" }, [[false, "목표 달성"], [true, "점수만 비교"]].map(([value, label]) =>
            button(label, () => set("scoreOnly", value, true), Boolean(rules.scoreOnly) === value ? "on" : "")))),
        h("div", { class: "k-form-grid" }, ...[
          rules.scoreOnly ? null : field("목표 퍼센트 (%)", h("input", {
            type: "number", min: "0.01", step: "0.01", value: rules.goalPct / 100, "data-keep": "rule-pct",
            onchange: (e) => {
              const value = Math.round(Number(e.target.value) * 100);
              if (!(value > 0)) e.target.value = rules.goalPct / 100;
              else set("goalPct", value);
            }
          }), "팀 기준 점수의 몇 %를 목표로 할지"),
          rules.scoreOnly ? null : count("팀 최소 기준 점수", "minBase", "티어 합이 이보다 낮으면 모자란 만큼 시작 점수"),
          count("치킨 점수 · 배틀로얄", "chickenBR"),
          count("치킨 점수 · 사녹", "chickenSN")
        ].filter(Boolean)),
        toggle("봇킬 차감 사용", "botOn", "라운드마다 인정 횟수를 넘는 봇킬만 차감"),
        rules.botOn ? h("div", { class: "k-form-grid" }, count("라운드당 인정 봇킬", "botFree"), count("초과 1킬당 차감", "botCost")) : null
      ].filter(Boolean)),
      h("section", { class: "k-rule-sec rotate" },
        h("h3", {}, "맵 로테이션"),
        h("div", { class: "k-field" }, h("span", {}, "맵 순서"),
          h("div", { class: "k-rotation" }, rotation.map((group, i) => h("button", {
            type: "button", class: `k-group ${group}`, disabled: locked, title: "누르면 빼기",
            onclick: () => { if (rotation.length > 1) set("rotation", rotation.filter((_, index) => index !== i), true); }
          }, `${i + 1} ${GROUP_LABEL[group]}`))),
          locked ? h("small", {}, "진행 중에는 바꿀 수 없습니다.") : h("div", { class: "k-row wrap" },
            Object.keys(GROUP_LABEL).map((group) => button(`+ ${GROUP_LABEL[group]}`, () => { if (rotation.length < 12) set("rotation", [...rotation, group], true); }, "ghost small")),
            PRESETS.map(([label, value]) => button(label, () => set("rotation", value.split(","), true), rotation.join() === value ? "on small" : "ghost small")))),
        h("ol", { class: "k-rounds-preview", "aria-label": "1라운드부터 12라운드까지의 맵 순서" },
          Array.from({ length: 12 }, (_, i) => {
            const group = rotation[i % rotation.length];
            return h("li", { class: `k-group ${group}` }, h("small", {}, i + 1), GROUP_SHORT[group]);
          })),
        toggle("배틀로얄 맵 중복 허용", "dupAllowed", "끄면 같은 주기에 같은 맵을 고를 때 경고만 표시")));
  }

  draw();
  return root;
}

// 규칙을 한 줄씩 읽기 쉽게 보여 준다.
export function ruleList(rules, extra = []) {
  const facts = [
    ["경기 방식", MODE_LABEL[rules.mode]],
    ...(rules.scoreOnly
      ? [["승부 방식", "점수만 비교"]]
      : [["목표", `기준 점수의 ${rules.goalPct / 100}%`], ["팀 최소 기준", `${rules.minBase}점`]]),
    ["치킨", `배틀로얄 ${rules.chickenBR}점 · 사녹 ${rules.chickenSN}점`],
    ["봇킬", rules.botOn ? `라운드당 ${rules.botFree}킬 인정, 초과 −${rules.botCost}` : "차감 없음"],
    ["로테이션", rules.rotation.map((group) => GROUP_SHORT[group]).join(" → ")],
    ...extra
  ];
  return h("dl", { class: "k-rulelist" }, facts.map(([label, value]) => h("div", {}, h("dt", {}, label), h("dd", {}, value))));
}

export function rulesSummary(rules) {
  return [
    MODE_LABEL[rules.mode],
    ...(rules.scoreOnly ? ["점수만 비교"] : [`목표 ${rules.goalPct / 100}%`, `최소 ${rules.minBase}점`]),
    `치킨 배${rules.chickenBR}/사${rules.chickenSN}`,
    rules.botOn ? `봇 ${rules.botFree}킬 인정·초과 −${rules.botCost}` : "봇 차감 없음",
    rules.rotation.map((g) => GROUP_SHORT[g]).join(""),
    rules.dupAllowed ? "맵 중복 허용" : "맵 중복 경고"
  ].join(" · ");
}
