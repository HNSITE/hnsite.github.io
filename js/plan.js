// 채널 등급(Free / Basic / Pro)과 한도를 한곳에서 정한다. 화면은 여기 값만 본다.
//
// 이용 상태(subscriptionStatus)
//   free    Free
//   lite    Basic
//   active  Pro   (예전의 "유료". 그대로 Pro 한도를 쓴다)
//   beta    베타    (Pro와 같은 한도)
//   trial   체험    (Pro와 같은 한도, 만료일이 있다)
//   expired 만료    (읽기만 된다. 이미 있는 기록은 하나도 가리지 않는다)
//   lite·active·beta·trial은 만료일이 있을 수 있다.
//
// 한도는 화면에서만 지킨다. 새로 만들 때만 막고, 진행 중인 회차나 저장된 기록은 건드리지 않는다.

export const STATUS_LABEL = { free: "Free", lite: "Basic", active: "Pro", beta: "베타", trial: "체험", expired: "만료" };
export const STATUS_LIST = ["free", "lite", "active", "beta", "trial", "expired"];

// 요금제 카드에 놓이는 세 단계. 베타·체험·만료는 Pro 칸에 놓는다.
export const TIERS = ["free", "lite", "paid"];
export const TIER_LABEL = { free: "Free", lite: "Basic", paid: "Pro" };
// 유료 신청에서 고를 수 있는 등급 → 승인했을 때 저장되는 이용 상태
export const REQUEST_GRADE = { lite: "lite", paid: "active" };

export const LIMITS = {
  free: {
    teams: 1,
    drafts: 1,
    bingoRooms: 1,
    members: 30,
    admins: 2,
    historyMatches: 5,
    logDays: 7,
    balance: false,
    bingoText: false,
    bingoImage: false
  },
  lite: {
    teams: 3,
    drafts: 2,
    bingoRooms: 3,
    members: 100,
    admins: 5,
    historyMatches: 20,
    logDays: 30,
    balance: true,
    bingoText: true,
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
    balance: true,
    bingoText: true,
    bingoImage: true
  }
};

// 요금제 화면에 보이는 값. 월 요금(원). 연 결제 할인은 없다.
export const PRICE = { free: 0, lite: 10000, paid: 30000 };

// 유료 신청은 planRequests/{채널 id} 문서 하나로 쌓인다. 개발자가 플랫폼 관리 화면에서 승인하면 지워진다.
// 문서의 plan 값("lite" | "paid")이 신청한 등급이다. 값이 없는 예전 신청은 Pro로 본다.
export const REQUEST_COLLECTION = "planRequests";
export const requestTier = (request) => (request?.plan === "lite" ? "lite" : "paid");

export const moneyText = (won) => (won === 0 ? "0원" : `${won.toLocaleString("ko-KR")}원`);

// 세 단계 비교표. 한도(LIMITS)에서 글자를 뽑으므로 숫자를 바꾸면 표도 따라 바뀐다.
// [이름] 한 칸짜리는 묶음 제목, [이름, 값 뽑는 함수]는 한 줄.
const yes = (value) => (value ? "●" : "—");
export const COMPARE = [
  ["킬내기"],
  ["팀 수 (한 회차)", (l) => `${l.teams}팀`],
  ["준비 중인 회차", (l) => `${l.drafts}개`],
  ["티어 균형 팀 짜기", (l) => yes(l.balance)],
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

// 카드에 한 줄씩 보이는 "포함 내용". Free는 한도 그대로, 위 단계는 아래 단계와 달라진 것만 보여 준다.
export function cardLines(kind) {
  const l = LIMITS[kind];
  const history = (v) => `기록·전적 ${Number.isFinite(v.historyMatches) ? `최근 ${v.historyMatches}회차` : "전체"} · 활동 기록 ${Number.isFinite(v.logDays) ? `최근 ${v.logDays}일` : "전체"}`;
  if (kind === "free") {
    return [`팀 ${l.teams}팀`, `준비 중인 회차 ${l.drafts}개`, `빙고방 ${l.bingoRooms}개`, `멤버 ${l.members}명 · 관리자 ${l.admins}명`, `기록·전적 최근 ${l.historyMatches}회차`, `활동 기록 최근 ${l.logDays}일`, "방송 화면"];
  }
  if (kind === "lite") {
    return ["Free의 모든 기능 +", `팀 ${l.teams}팀`, `준비 중인 회차 ${l.drafts}개`, `빙고방 ${l.bingoRooms}개`, `멤버 ${l.members}명 · 관리자 ${l.admins}명`, "티어 균형 팀 짜기", "자유 텍스트 빙고", history(l)];
  }
  return ["Basic의 모든 기능 +", `팀 ${l.teams}팀`, `준비 중인 회차 ${l.drafts}개`, `빙고방 ${l.bingoRooms}개`, `멤버 ${l.members}명 · 관리자 ${l.admins}명`, "빙고 사진", "기록·전적 · 활동 기록 전체"];
}

const DAY = 86400000;

// 이용 상태 → 어느 한도표를 쓰는지. lite만 Basic이고, Pro·베타·체험·만료는 Pro 한도다.
const tierOf = (status) => (status === "free" ? "free" : status === "lite" ? "lite" : "paid");

// 채널 문서 하나로 지금 등급을 알아낸다. 값이 없으면 예전 채널이므로 베타로 본다.
export function planInfo(channel) {
  const raw = channel?.subscriptionStatus;
  const stored = STATUS_LIST.includes(raw) ? raw : "beta";
  let status = stored;
  const endsAt = channel?.subscriptionEndsAt?.toMillis?.() ?? null;
  const hasEnd = Number.isFinite(endsAt);
  if (status !== "free" && hasEnd && endsAt <= Date.now()) status = "expired";
  // 날짜가 지나 만료로 보여도 한도는 저장된 등급을 따른다.
  const tier = tierOf(stored);
  return {
    status,
    label: STATUS_LABEL[status],
    tier,
    free: status === "free",
    expired: status === "expired",
    endsAt: hasEnd ? endsAt : null,
    daysLeft: hasEnd ? Math.ceil((endsAt - Date.now()) / DAY) : null,
    limits: LIMITS[tier]
  };
}

// 이름표에 쓰는 글자. 예: "Pro · 12일 남음", "Free"
export function planText(plan) {
  if (plan.endsAt === null || plan.expired || plan.free) return plan.label;
  return `${plan.label} · ${Math.max(plan.daysLeft, 0)}일 남음`;
}

// 숫자 한도를 "3/6" 처럼 보여 준다. 끝이 없으면 쓴 수만 보여 준다.
export const countText = (used, max) => (Number.isFinite(max) ? `${used}/${max}` : String(used));

export const isFull = (used, max) => Number.isFinite(max) && used >= max;

// 지금 등급보다 위 단계 중 이 한도가 처음 늘어나는 곳. 없으면 null.
function tierAbove(plan, key) {
  return TIERS.slice(TIERS.indexOf(plan.tier) + 1).find((tier) => LIMITS[tier][key] > plan.limits[key]) ?? null;
}

const upText = (plan, key, unit) => {
  const up = tierAbove(plan, key);
  return up ? ` · ${TIER_LABEL[up]} 채널은 ${LIMITS[up][key]}${unit}까지` : "";
};

// 한도를 넘는 일을 하려 할 때 띄우는 한 줄. 예: "팀 3팀 · 최대 1팀 · Basic 채널은 3팀까지"
export function overText(label, key, need, plan, unit = "개") {
  return `${label} ${need}${unit} · 최대 ${plan.limits[key]}${unit}${upText(plan, key, unit)}`;
}

// 한도에 닿았을 때 띄우는 한 줄. 예: "준비 중인 회차 1/1개 · Basic 채널은 2개까지"
export function fullText(label, key, used, plan, unit = "개") {
  return `${label} ${used}/${plan.limits[key]}${unit}${upText(plan, key, unit)}`;
}

// 잠긴 기능을 눌렀을 때 띄우는 한 줄. 그 기능이 처음 열리는 단계를 알려 준다.
export function lockText(key) {
  const first = TIERS.find((tier) => LIMITS[tier][key]);
  return first === "lite" ? "Basic 이상 채널 기능입니다." : "Pro 채널 기능입니다.";
}

// 가려진 것이 다시 보이는 단계의 이름. 예: 기록 한도는 Free에서 "Basic", Basic에서 "Pro"
export function unlockLabel(plan, key) {
  const up = tierAbove(plan, key);
  return up ? TIER_LABEL[up] : "";
}
