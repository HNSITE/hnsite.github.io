/*
 * 설명서 내용을 역할에 맞게 모아 주는 공용 코드.
 * 설명서 페이지(manual.html)와 오른쪽 패널(manual-panel.js)이 함께 쓴다.
 * 일반 사용자 설명서를 열 때는 관리자 설명서 파일을 내려받지 않는다.
 */

export const VIEW_LABEL = {
  admin: "관리자 설명서",
  user: "일반 사용자 설명서"
};

const cache = {};

async function loadParts(view) {
  if (!cache.common) cache.common = await import("./manual-common.js");
  if (!cache[view]) {
    cache[view] = await import(view === "admin" ? "./manual-admin.js" : "./manual-user.js");
  }
  return { common: cache.common, role: cache[view] };
}

// view: "admin" 또는 "user"
export async function manualHtml(view) {
  const { common, role } = await loadParts(view);

  const troubleAll = view === "admin"
    ? common.troubleAll.map((html) => html.replaceAll("관리자에게 말해요", "소유자나 개발자에게 말해요"))
    : common.troubleAll;

  return [
    ...common.intro,
    ...common.start,
    ...role.body,
    "<h2>막혔을 때 해결하기</h2>",
    `<p>${role.troubleIntro}</p>`,
    ...troubleAll,
    ...role.trouble,
    ...common.glossary
  ].join("\n");
}
