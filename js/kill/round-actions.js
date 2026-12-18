// 목록에서 바로 쓰는 회차 버튼 (관리자 전용)

import * as store from "./store.js";
import { askText, h, run, showConfirm } from "./ui.js";

// 준비 중인 회차는 확인만 받고, 끝난 회차는 사유를 받고 지운다. (끝난 회차는 기록 화면에서 복구할 수 있다.)
export async function deleteMatchFromList(match) {
  if (match.status === "draft") {
    if (!await showConfirm(`"${match.title}"을(를) 삭제할까요?`, { danger: true, confirmText: "삭제" })) return false;
    return run(() => store.deleteMatch(match.id, "준비 취소"), "삭제했습니다.");
  }

  const reason = await askText("회차 삭제", match.title, { confirm: "삭제" });
  if (reason === null) return false;
  return run(() => store.deleteMatch(match.id, reason), "삭제했습니다.");
}

export function rowDeleteButton(match) {
  return h("button", {
    type: "button",
    class: "k-row-delete",
    "aria-label": `${match.title} 삭제`,
    onclick: () => deleteMatchFromList(match)
  }, "삭제");
}
