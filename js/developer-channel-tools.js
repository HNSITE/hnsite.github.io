// 개발자 전용 배경 작업: 처리하지 않은 신청(채널 생성 신청, 유료 신청)의 수를 계속 지켜보고,
// 왼쪽 메뉴의 '플랫폼 관리' 옆 숫자로 알린다. 관리 화면 자체는 admin.html(admin.js)에 있다.

import { isDeveloper } from "./channel-context.js";
import { watchCreationRequests, watchPlanRequests } from "./admin-actions.js";

let started = false;

export async function initDeveloperChannelTools(user, profile, context = null) {
  if (started || !isDeveloper(profile)) return;
  started = true;
  watchCreationRequests();
  watchPlanRequests();
}
