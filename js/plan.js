// 채널 등급(무료/유료)과 한도를 한곳에서 정한다. 화면은 여기 값만 본다.
//
// 이용 상태(subscriptionStatus)
//   free    무료
//   beta    베타   (유료와 같은 한도)
//   trial   체험   (유료와 같은 한도, 만료일이 있다)
//   active  유료   (만료일이 있다)
//   expired 만료   (읽기만 된다. 이미 있는 기록은 하나도 가리지 않는다)
//
// 한도는 화면에서만 지킨다. 새로 만들 때만 막고, 진행 중인 회차나 저장된 기록은 건드리지 않는다.

export const STATUS_LABEL = { free: "무료", beta: "베타", trial: "체험", active: "유료", expired: "만료" };
export const STATUS_LIST = ["free", "beta", "trial", "active", "expired"];
export const PAID_ONLY = "유료 채널 기능입니다.";

export const BOARD_VIEWS = ["team", "kills", "damage", "rotate"];

export const LIMITS = {
  free: {
    teams: 6,
    drafts: 1,
    bingoRooms: 2,
    members: 30,
    admins: 2,
    historyMatches: 5,
    logDays: 7,
    boardViews: ["team"],
    balance: false,
    auction: false,
    bingoText: false,
    bingoImage: false
  },
  paid: {
    teams: 30,
    drafts: 5,
    bingoRooms: 5,
    members: 200,
    admins: 10,
    historyMatches: Infinity,
    logDays: Infinity,
    boardViews: BOARD_VIEWS,
    balance: true,
    auction: true,
    bingoText: true,
    bingoImage: true
  }
};

// 요금제 화면에 보이는 값. 유료 월 요금(원). 연 결제 할인은 없다.
export const PRICE = { free: 0, paid: 30000 };

// 유료 신청은 planRequests/{채널 id} 문서 하나로 쌓인다. 개발자가 플랫폼 관리 화면에서 승인하면 지워진다.
export const REQUEST_COLLECTION = "planRequests";

export const moneyText = (won) => (won === 0 ? "0원" : `${won.toLocaleString("ko-KR")}원`);

// 무료·유료 비교표. 한도(LIMITS)에서 글자를 뽑으므로 숫자를 바꾸면 표도 따라 바뀐다.
// [이름] 한 칸짜리는 묶음 제목, [이름, 값 뽑는 함수]는 한 줄.
const yes = (value) => (value ? "●" : "—");
export const COMPARE = [
  ["킬내기"],
  ["팀 수 (한 회차)", (l) => `${l.teams}팀`],
  ["준비 중인 회차", (l) => `${l.drafts}개`],
  ["티어 균형 팀 짜기", (l) => yes(l.balance)],
  ["경매 교체·내역", (l) => yes(l.auction)],
  ["방송 화면 종류", (l) => `${l.boardViews.length}종`],
  ["기록·전적", (l) => (Number.isFinite(l.historyMatches) ? `최근 ${l.historyMatches}회차` : "전체")],
  ["활동 기록", (l) => (Number.isFinite(l.logDays) ? `최근 ${l.logDays}일` : "전체")],
  ["빙고"],
  ["동시 빙고방", (l) => `${l.bingoRooms}개`],
  ["자유 텍스트 빙고", (l) => yes(l.bingoText)],
  ["빙고 사진", (l) => yes(l.bingoImage)],
  ["채널"],
  ["멤버", (l) => `${l.members}명`],
  ["관리자 (소유자 제외)", (l) => `${l.admins}명`]
];

// 카드에 한 줄씩 보이는 "포함 내용". 무료는 한도 그대로, 유료는 무료와 달라진 것만 보여 준다.
export function cardLines(kind) {
  const l = LIMITS[kind];
  if (kind === "free") {
    return [`팀 ${l.teams}팀`, `준비 중인 회차 ${l.drafts}개`, `빙고방 ${l.bingoRooms}개`, `멤버 ${l.members}명`, `기록·전적 최근 ${l.historyMatches}회차`, `활동 기록 최근 ${l.logDays}일`, "방송 화면 팀 순위"];
  }
  return ["무료의 모든 기능 +", `팀 ${l.teams}팀`, `준비 중인 회차 ${l.drafts}개`, `빙고방 ${l.bingoRooms}개`, `멤버 ${l.members}명 · 관리자 ${l.admins}명`, "티어 균형 팀 짜기", "경매 교체·내역", `방송 화면 ${l.boardViews.length}종`, "자유 텍스트 빙고 · 빙고 사진", "기록·전적 · 활동 기록 전체"];
}

const DAY = 86400000;

// 채널 문서 하나로 지금 등급을 알아낸다. 값이 없으면 예전 채널이므로 베타로 본다.
export function planInfo(channel) {
  const raw = channel?.subscriptionStatus;
  let status = STATUS_LIST.includes(raw) ? raw : "beta";
  const endsAt = channel?.subscriptionEndsAt?.toMillis?.() ?? null;
  const hasEnd = Number.isFinite(endsAt);
  if (status !== "free" && hasEnd && endsAt <= Date.now()) status = "expired";
  const free = status === "free";
  return {
    status,
    label: STATUS_LABEL[status],
    free,
    expired: status === "expired",
    endsAt: hasEnd ? endsAt : null,
    daysLeft: hasEnd ? Math.ceil((endsAt - Date.now()) / DAY) : null,
    limits: free ? LIMITS.free : LIMITS.paid
  };
}

// 이름표에 쓰는 글자. 예: "유료 · 12일 남음", "무료"
export function planText(plan) {
  if (plan.endsAt === null || plan.expired || plan.free) return plan.label;
  return `${plan.label} · ${Math.max(plan.daysLeft, 0)}일 남음`;
}

// 숫자 한도를 "3/6" 처럼 보여 준다. 끝이 없으면 쓴 수만 보여 준다.
export const countText = (used, max) => (Number.isFinite(max) ? `${used}/${max}` : String(used));

export const isFull = (used, max) => Number.isFinite(max) && used >= max;

// 한도를 넘는 일을 하려 할 때 띄우는 한 줄. 예: "팀 8팀 · 최대 6팀 · 유료 채널은 30팀까지"
export function overText(label, key, need, plan, unit = "개") {
  const now = `${label} ${need}${unit} · 최대 ${plan.limits[key]}${unit}`;
  return plan.free ? `${now} · 유료 채널은 ${LIMITS.paid[key]}${unit}까지` : now;
}

// 한도에 닿았을 때 띄우는 한 줄. 예: "준비 중인 회차 1/1개 · 유료 채널은 5개까지"
export function fullText(label, key, used, plan, unit = "개") {
  const max = plan.limits[key];
  const now = `${label} ${used}/${max}${unit}`;
  return plan.free ? `${now} · 유료 채널은 ${LIMITS.paid[key]}${unit}까지` : now;
}
