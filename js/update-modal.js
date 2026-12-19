import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  setDoc,
  where
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { showConfirm, showNotice } from "./ui-dialog.js";
import { firebaseErrorMessage } from "./error-messages.js";

const UPDATE_BADGE_DAYS = 3;

const fallbackUpdates = [
  {
    id: "fallback-20261218-roster",
    date: "2026.12.18",
    title: "킬내기 명단·티어를 가로로 보고, 티어 없는 사람에게 점수를 줄 수 있어요",
    items: [
      "명단·티어에서 티어마다 한 줄로 나오고, 이름이 옆으로 나란히 놓입니다.",
      "티어가 없는 사람은 이름 밑에서 목표 점수와 사망 감점을 바로 정할 수 있습니다.",
      "정해 둔 점수는 회차 준비와 중간 참여 팀에서 처음 값으로 들어가고, 회차마다 바꿔 쓸 수도 있습니다.",
      "목표 점수와 사망 감점이 없어도 경기를 시작할 수 있습니다. 모두 0점으로 보고, 목표 없이 점수가 높은 팀이 1위가 됩니다.",
      "회차 규칙에 승부 방식이 생겼습니다. 목표 달성 또는 점수만 비교 중에서 고를 수 있고, 점수만 비교는 티어가 있어도 목표 없이 점수로 순위를 냅니다.",
      "방송 화면의 점수 옆에 '점'이 붙습니다. 점수만 비교 회차는 목표와 막대 없이 점수만 나옵니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261219-setup",
    date: "2026.12.19",
    title: "회차 준비 화면이 바뀌었어요",
    items: [
      "팀 짜기가 위에, 참가자 명단이 아래에 나옵니다.",
      "참가자 명단이 명단·티어 화면처럼 티어마다 한 줄씩 가로로 나옵니다.",
      "티어 줄에는 참가하는 사람만 나옵니다. 참가하지 않는 사람은 맨 아래 불참 줄에 접혀 있고, 펼쳐서 이름을 누르면 참가로 들어갑니다. 이름을 검색하면 불참 중인 사람도 함께 나옵니다.",
      "자리별 뽑기가 생겼습니다. 1번 자리 뽑기를 누르면 높은 티어부터 팀 수만큼 1번 자리가 채워지고, 2번 자리 뽑기를 누르면 그다음 티어가 2번 자리를 채웁니다. 스쿼드는 4번 자리까지 있습니다.",
      "다 찬 자리는 다시 뽑기로 바뀌어, 그 자리 사람들끼리 팀을 다시 섞을 수 있습니다. 고정한 자리는 그대로 둡니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218-board",
    date: "2026.12.18",
    title: "방송 화면에서 개인 순위가 빠졌어요",
    items: [
      "방송 화면에는 팀 순위만 나옵니다. 개인 킬, 개인 딜, 자동 전환 선택이 없어졌습니다.",
      "제목줄에 진행 중인 라운드 수가 나오지 않습니다. 목표가 있는 회차는 목표만 보입니다.",
      "세로 모양 방송 화면에도 목표를 이룬 팀 이름 옆에 '달성' 표시가 나옵니다.",
      "요금제 비교표와 설명서에서 방송 화면 종류 항목이 빠졌습니다. 무료도 유료도 방송 화면은 똑같이 씁니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218-list",
    date: "2026.12.18",
    title: "채널 목록과 플랫폼 관리를 보기 쉽게 다듬었어요",
    items: [
      "채널 카드에 이름과 내 역할, 쓰는 기능이 한 줄로 보입니다. 카드 어디를 눌러도 들어갑니다.",
      "가장 최근에 들어간 채널이 위로 오고, 카드 아래에 마지막으로 들어간 때가 보입니다. 이 기록은 쓰고 있는 브라우저에만 남습니다.",
      "개발자의 플랫폼 관리 채널 표에 멤버 수, 최근 활동, 생성일이 생겼고, 처리할 일이 있는 채널이 위로 오는 급한 순으로 열립니다.",
      "채널을 열면 멤버, 승인 대기, 진행 중인 빙고방과 킬내기 수, 소유자 이메일(복사 버튼)이 맨 위에 보입니다.",
      "플랫폼 관리의 개발자 메뉴 이름이 관리자로 바뀌었고, 사람마다 역할이 보입니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218-plan",
    date: "2026.12.18",
    title: "채널에 무료와 유료 등급이 생겼어요",
    items: [
      "무료 채널은 팀 6팀, 준비 중인 회차 1개, 빙고방 2개, 채널 멤버 30명까지 쓸 수 있습니다.",
      "유료 채널은 팀 30팀, 준비 중인 회차 5개, 빙고방 5개, 채널 멤버 200명까지 쓸 수 있습니다.",
      "티어 균형 팀 짜기, 경매 교체, 자유 텍스트 빙고, 빙고 사진은 유료 채널 기능입니다. 잠긴 버튼에는 🔒가 붙습니다.",
      "무료 채널은 기록·전적을 최근 5회차, 활동 기록을 최근 7일까지 볼 수 있습니다. 오래된 기록은 지워지지 않고 가려지기만 합니다.",
      "점수 입력과 규칙 설정은 무료도 똑같이 쓸 수 있습니다.",
      "소유자와 관리자는 관리 메뉴의 요금제에서 금액과 기능 비교표를 보고, 유료 신청 버튼으로 유료를 신청할 수 있습니다. 개발자가 승인하면 유료로 바뀝니다.",
      "개발자에게는 왼쪽 메뉴에 플랫폼 관리가 생겼습니다. 채널, 신청, 관리자를 한 화면에서 표로 보고 바로 고칠 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218",
    date: "2026.12.18",
    title: "팀 짜기와 화면이 더 편해졌어요",
    items: [
      "티어 균형으로 팀을 짜면 팀 점수 차이가 훨씬 작아졌습니다. 16명 스쿼드 기준 10점 차이가 2점 차이로 줄었습니다.",
      "남은 사람만 채우기도 같은 방식으로 팀 점수를 맞춥니다. 고정한 자리와 묶은 인원은 그대로 유지됩니다.",
      "브라우저를 닫았다가 다시 열어도 로그인 상태가 유지되도록 고쳤습니다.",
      "채널과 사용자 정보를 불러오는 안내가 화면 가운데에 표시됩니다.",
      "OBS 방송 주소가 2개로 줄었고, 방송에 보여 줄 화면과 배치는 사이트에서 고를 수 있습니다.",
      "여러 화면의 설명 문장을 줄여 버튼과 글씨 중심으로 간결하게 정리했습니다.",
      "일반 사용자에게는 만들 수 없는 '새 빙고방' 버튼이 홈 화면에 보이지 않습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261217",
    date: "2026.12.17",
    title: "킬내기가 추가되고 화면이 새로워졌어요",
    items: [
      "킬내기를 채널에서 이용할 수 있습니다. 경기 현황, 팀 보기, 내 팀 시트, 기록·전적 화면이 생겼습니다.",
      "내 팀 시트에 라운드마다 킬·딜·사망·치킨·봇킬을 입력하면 점수와 순위가 바로 계산됩니다.",
      "관리자는 회차를 만들고 참가자를 고른 뒤 티어 균형 또는 완전 랜덤으로 팀을 짤 수 있습니다.",
      "자리 맞바꾸기, 자리 고정, 함께 가기 묶음, 팀 이름 바꾸기, 경매 교체를 쓸 수 있습니다.",
      "관리자는 명단·티어와 경기 규칙(목표 퍼센트, 치킨 점수, 봇킬, 맵 로테이션)을 설정할 수 있습니다.",
      "방송 순위표를 OBS 화면에 띄울 수 있습니다.",
      "컴퓨터 화면이 왼쪽 메뉴 구조로 바뀌어 홈, 빙고, 킬내기를 더 쉽게 오갈 수 있습니다.",
      "밝은 화면과 어두운 화면 중에서 고를 수 있습니다.",
      "채널 검색과 빙고방에 소유자 이름과 이메일이 보이지 않도록 정리했습니다.",
      "맵을 고르지 않은 라운드를 표시해 줍니다.",
      "휴대폰에서 팀 이름이 세로로 깨져 보이던 문제와 채널 생성 신청 버튼 글씨가 보이지 않던 문제를 고쳤습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260819",
    date: "2026.08.19",
    title: "알파벳 빙고 무작위 배치가 더 편해졌어요",
    items: [
      "알파벳 빙고에서 무작위 배치를 선택하면 방을 만들기 전에 실제 배치를 미리 확인할 수 있습니다.",
      "다시 셔플 버튼을 눌러 원하는 배치가 나올 때까지 알파벳 순서를 바꿀 수 있습니다.",
      "빙고방을 생성하면 미리보기에서 확인한 알파벳 배치가 그대로 적용됩니다.",
      "빙고판 크기를 변경하면 선택한 크기에 맞춰 새로운 무작위 배치 미리보기가 자동으로 만들어집니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260814",
    date: "2026.08.14",
    title: "화면과 이용 편의성이 더 좋아졌어요",
    items: [
      "한 번 로그인하면 브라우저를 다시 열어도 로그인 상태가 더 안정적으로 유지됩니다.",
      "상단 메뉴를 간결하게 정리해 홈, 빙고, 업데이트, 채널 이동과 내 정보를 더 쉽게 찾을 수 있습니다.",
      "상단 메뉴에서 채널 프로필 사진과 Google 계정 프로필 사진을 함께 확인할 수 있습니다.",
      "자주 이용하는 채널을 즐겨찾기에 등록해 채널 선택 화면에서 빠르게 들어갈 수 있습니다.",
      "모바일에서도 상단 메뉴가 길어지지 않도록 화면 구성을 개선했습니다.",
      "내 정보, 채널 정보와 채널 공유 화면의 디자인을 개선해 입력 항목과 버튼을 더 편하게 확인할 수 있습니다.",
      "삭제된 채널이 채널 검색 결과에 남아 보이는 문제를 개선했습니다.",
      "가입한 채널로 이동하는 버튼 문구를 더 알아보기 쉬운 '채널 입장'으로 변경했습니다.",
      "채널을 채널명이 포함된 공유 링크로 간편하게 초대할 수 있습니다.",
      "사용자명을 직접 변경할 수 있으며 이미 사용 중인 사용자명은 사용할 수 없습니다.",
      "채널 소유자는 채널 이름과 프로필 사진을 직접 변경할 수 있으며 이미 사용 중인 채널 이름은 사용할 수 없습니다.",
      "채널 이용이 중지되거나 권한이 변경되면 현재 화면에도 빠르게 반영됩니다.",
      "사용자명이나 채널 정보를 저장하면 새로고침 없이 변경 내용이 바로 화면에 반영됩니다.",
      "채널 이용이 중지되어도 기존 빙고방과 이용 기록은 삭제되지 않습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260813",
    date: "2026.08.13",
    title: "채널 이용과 사용자 관리가 개선됐어요",
    items: [
      "채널 가입 신청은 채널 소유자 또는 관리자의 승인 후 이용할 수 있습니다.",
      "채널 사용자 관리에서 가입 승인과 사용 중인 사용자를 확인할 수 있습니다.",
      "채널에서 추방되는 사용자가 진행 중인 빙고방의 방장인 경우 해당 방은 자동으로 종료됩니다.",
      "채널마다 빙고·킬내기 중 제공되는 기능이 다를 수 있으며 제공되는 메뉴만 이용할 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260812",
    date: "2026.08.12",
    title: "빙고 기능과 편의성이 더 좋아졌어요",
    items: [
      "빙고판 전체 선택·전체 해제와 실행 취소를 사용할 수 있습니다.",
      "체크된 칸, 남은 칸, 완성 빙고 수와 먹은 치킨 수량을 한눈에 확인할 수 있습니다.",
      "치킨 수량 변경 기록에서 변경 사용자와 시간을 확인하고 잘못된 기록을 취소할 수 있습니다.",
      "숫자 빙고 외에 알파벳 빙고와 자유 텍스트 빙고를 만들 수 있습니다.",
      "알파벳 직접 지정, 한번에 입력, 자동 채우기와 섞기 기능을 사용할 수 있습니다.",
      "빙고방 종료 결과 보관, 방장 위임, 방 복제, 초대 링크·QR 코드를 사용할 수 있습니다.",
      "방 목록 검색·필터·즐겨찾기와 네트워크 상태 안내가 추가되었습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260811",
    date: "2026.08.11",
    title: "빙고방 이용 기능이 개선됐어요",
    items: [
      "체크한 빙고 칸은 새로고침하거나 다시 접속해도 그대로 유지됩니다.",
      "방장은 참가자를 추가하거나 제외할 수 있으며 검색과 페이지 이동으로 쉽게 찾을 수 있습니다.",
      "빙고판은 최대 10 × 10까지 만들 수 있습니다."
    ],
    published: true,
    fallback: true
  }
];

let currentProfile = null;
let managedUpdates = [];
let visibleUpdates = [...fallbackUpdates];
let initialized = false;
let editingUpdateId = null;

const isUpdateOwner = () => currentProfile?.platformRole === "developer" || currentProfile?.role === "developer";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function normalizeDate(value) {
  const text = String(value || "").trim();
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(text)) return text;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.replaceAll("-", ".");
  return "";
}

function inputDate(value) {
  return normalizeDate(value).replaceAll(".", "-");
}

function parseUpdateDate(value) {
  const parts = normalizeDate(value).split(".").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return null;
  const [year, month, day] = parts;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

function updateSortValue(update) {
  return parseUpdateDate(update.date)?.getTime?.() || 0;
}

function rebuildVisibleUpdates() {
  const managedById = new Map(managedUpdates.map((item) => [item.id, item]));
  const fallbackIds = new Set(fallbackUpdates.map((item) => item.id));
  const mergedFallbacks = fallbackUpdates.map((item) => ({ ...item, ...(managedById.get(item.id) || {}), fallback: true }));
  const custom = managedUpdates.filter((item) => !fallbackIds.has(item.id) && item.published !== false);
  visibleUpdates = [...custom, ...mergedFallbacks.filter((item) => item.published !== false)]
    .sort((a, b) => updateSortValue(b) - updateSortValue(a));
}

function isLatestUpdateInBadgeWindow() {
  const latestDate = parseUpdateDate(visibleUpdates[0]?.date);
  if (!latestDate) return false;

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const expiresAt = new Date(latestDate);
  expiresAt.setDate(expiresAt.getDate() + UPDATE_BADGE_DAYS);
  return today >= latestDate && today < expiresAt;
}

function createUpdateButton() {
  const topbarUser = document.querySelector(".topbar-user");
  if (!topbarUser || document.getElementById("updateNewsButton")) return document.getElementById("updateNewsButton");

  const button = document.createElement("button");
  button.id = "updateNewsButton";
  button.className = "update-news-button";
  button.type = "button";
  button.innerHTML = `
    <span class="update-news-label">업데이트</span>
    <span id="updateUnreadBadge" class="update-unread-badge hidden">NEW</span>
  `;

  const logoutButton = topbarUser.querySelector("#logoutButton");
  if (logoutButton) topbarUser.insertBefore(button, logoutButton);
  else topbarUser.appendChild(button);
  return button;
}

function createUpdateModal() {
  if (document.getElementById("updateNewsModal")) return document.getElementById("updateNewsModal");

  const modal = document.createElement("div");
  modal.id = "updateNewsModal";
  modal.className = "update-news-modal hidden";
  modal.innerHTML = `
    <div class="update-news-backdrop" data-close-update-modal></div>
    <section class="update-news-dialog" role="dialog" aria-modal="true" aria-labelledby="updateNewsTitle">
      <div class="update-news-header">
        <div>
          <p class="eyebrow">WHAT'S NEW</p>
          <h2 id="updateNewsTitle">업데이트 소식</h2>
        </div>
        <div class="update-news-header-actions">
          <button id="updateManageButton" class="secondary compact-button hidden" type="button">업데이트 관리</button>
          <button class="modal-close-button" type="button" aria-label="업데이트 창 닫기" data-close-update-modal>×</button>
        </div>
      </div>
      <div id="updateNewsView" class="update-news-list"></div>
      <div id="updateManageView" class="update-manage-view hidden">
        <form id="updateManageForm" class="update-manage-form">
          <input id="updateEditId" type="hidden" />
          <label>업데이트 날짜<input id="updateManageDate" type="date" required /></label>
          <label>제목<input id="updateManageTitle" type="text" maxlength="80" required placeholder="사용자에게 보여줄 제목" /></label>
          <label class="update-items-field">내용<textarea id="updateManageItems" rows="5" maxlength="1000" required placeholder="한 줄에 한 항목씩 입력"></textarea></label>
          <label class="update-publish-check"><input id="updateManagePublished" type="checkbox" checked /> 사용자에게 공개</label>
          <div class="update-manage-actions">
            <button id="updateManageSave" type="submit">등록</button>
            <button id="updateManageCancel" class="secondary hidden" type="button">수정 취소</button>
            <button id="updateManageBack" class="secondary" type="button">소식 보기</button>
          </div>
          <p id="updateManageMessage" class="message"></p>
        </form>
        <div id="updateManageList" class="update-manage-list"></div>
      </div>
    </section>
  `;

  document.body.appendChild(modal);
  return modal;
}

function setUnreadBadgeVisible(visible) {
  document.getElementById("updateUnreadBadge")?.classList.toggle("hidden", !visible);
}

function renderUpdateList() {
  const container = document.getElementById("updateNewsView");
  if (!container) return;
  if (!visibleUpdates.length) {
    container.innerHTML = '<div class="update-news-empty">아직 등록된 업데이트 소식이 없습니다.</div>';
    return;
  }

  container.innerHTML = visibleUpdates.map((update, index) => `
    <article class="update-news-item${index === 0 ? " latest" : ""}">
      <div class="update-news-item-head">
        <time>${escapeHtml(update.date)}</time>
        ${index === 0 ? '<span class="update-latest-pill">최신</span>' : ""}
      </div>
      <h3>${escapeHtml(update.title)}</h3>
      <ul>${(update.items || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </article>
  `).join("");
}

function renderManageList() {
  const container = document.getElementById("updateManageList");
  if (!container || !isUpdateOwner()) return;
  const fallbackIds = new Set(fallbackUpdates.map((item) => item.id));
  const managedById = new Map(managedUpdates.map((item) => [item.id, item]));
  const items = [
    ...fallbackUpdates.map((item) => ({ ...item, ...(managedById.get(item.id) || {}), fallback: true })),
    ...managedUpdates.filter((item) => !fallbackIds.has(item.id))
  ].sort((a, b) => updateSortValue(b) - updateSortValue(a));

  if (!items.length) {
    container.innerHTML = '<div class="update-manage-empty">등록된 업데이트가 없습니다.</div>';
    return;
  }

  container.innerHTML = "";
  items.forEach((update) => {
    const item = document.createElement("article");
    item.className = "update-manage-item";
    item.innerHTML = `
      <div class="update-manage-item-main">
        <div class="update-manage-meta">
          <time>${escapeHtml(update.date)}</time>
          <span class="${update.published === false ? "update-draft-pill" : "update-published-pill"}">${update.published === false ? "비공개" : "공개"}</span>
          ${update.fallback ? '<span class="update-default-pill">기존 소식</span>' : ""}
        </div>
        <strong>${escapeHtml(update.title)}</strong>
        <p>${escapeHtml((update.items || []).join(" · "))}</p>
      </div>
      <div class="update-manage-item-actions"></div>
    `;
    const actions = item.querySelector(".update-manage-item-actions");
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "secondary compact-button";
    edit.textContent = "수정";
    edit.addEventListener("click", () => beginEditUpdate(update));
    actions.appendChild(edit);
    if (!update.fallback) {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "danger-outline compact-button";
      remove.textContent = "삭제";
      remove.addEventListener("click", () => removeManagedUpdate(update));
      actions.appendChild(remove);
    }
    container.appendChild(item);
  });
}

function resetManageForm() {
  editingUpdateId = null;
  document.getElementById("updateEditId").value = "";
  document.getElementById("updateManageForm").reset();
  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  document.getElementById("updateManageDate").value = localDate;
  document.getElementById("updateManagePublished").checked = true;
  document.getElementById("updateManagePublished").disabled = false;
  document.getElementById("updateManageSave").textContent = "등록";
  document.getElementById("updateManageCancel").classList.add("hidden");
  const message = document.getElementById("updateManageMessage");
  message.textContent = "";
  message.classList.remove("success");
}

function beginEditUpdate(update) {
  editingUpdateId = update.id;
  document.getElementById("updateEditId").value = update.id;
  document.getElementById("updateManageDate").value = inputDate(update.date);
  document.getElementById("updateManageTitle").value = update.title || "";
  document.getElementById("updateManageItems").value = (update.items || []).join("\n");
  const publishCheck = document.getElementById("updateManagePublished");
  publishCheck.checked = update.fallback ? true : update.published !== false;
  publishCheck.disabled = Boolean(update.fallback);
  document.getElementById("updateManageSave").textContent = "수정 저장";
  document.getElementById("updateManageCancel").classList.remove("hidden");
  document.getElementById("updateManageForm").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function writeUpdateAudit(action, update, detail) {
  try {
    await addDoc(collection(db, "platformAuditLogs"), {
      actorUid: currentProfile.uid || "",
      actorName: currentProfile.name || currentProfile.email || "개발자",
      actorEmail: currentProfile.email || "",
      action,
      targetUid: "",
      targetName: update.title || "업데이트",
      targetEmail: "",
      detail: String(detail || "").slice(0, 500),
      createdAt: serverTimestamp()
    });
  } catch (error) {
    console.error("업데이트 관리 이력 저장 실패", error);
  }
}

async function saveManagedUpdate(event) {
  event.preventDefault();
  if (!isUpdateOwner()) return;
  const message = document.getElementById("updateManageMessage");
  const date = normalizeDate(document.getElementById("updateManageDate").value);
  const title = document.getElementById("updateManageTitle").value.trim();
  const items = document.getElementById("updateManageItems").value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 12);
  const published = document.getElementById("updateManagePublished").checked;

  if (!date || !title || !items.length) {
    message.textContent = "날짜, 제목, 업데이트 내용을 모두 입력해주세요.";
    return;
  }

  const payload = { date, title, items, published, updatedAt: serverTimestamp() };
  try {
    if (editingUpdateId) {
      const fallbackIds = new Set(fallbackUpdates.map((item) => item.id));
      if (fallbackIds.has(editingUpdateId)) {
        const alreadyOverridden = managedUpdates.some((item) => item.id === editingUpdateId);
        if (alreadyOverridden) await updateDoc(doc(db, "platformUpdates", editingUpdateId), { ...payload, published: true });
        else await setDoc(doc(db, "platformUpdates", editingUpdateId), { ...payload, published: true, createdAt: serverTimestamp() });
      } else {
        await updateDoc(doc(db, "platformUpdates", editingUpdateId), payload);
      }
      await writeUpdateAudit("update_edit", { title }, `${date} · ${fallbackIds.has(editingUpdateId) ? "기존 소식" : (published ? "공개" : "비공개")}`);
      message.textContent = "업데이트 내용을 수정했습니다.";
    } else {
      await addDoc(collection(db, "platformUpdates"), { ...payload, createdAt: serverTimestamp() });
      await writeUpdateAudit("update_create", { title }, `${date} · ${published ? "공개" : "비공개"}`);
      message.textContent = "업데이트를 등록했습니다.";
    }
    message.classList.add("success");
    await loadUpdates();
    resetManageForm();
    renderManageList();
  } catch (error) {
    console.error(error);
    message.classList.remove("success");
    message.textContent = firebaseErrorMessage(error, "업데이트 저장에 실패했습니다.");
  }
}

async function removeManagedUpdate(update) {
  if (!isUpdateOwner()) return;
  const confirmed = await showConfirm(
    `${update.title} 업데이트를 삭제할까요?`,
    { title: "업데이트 삭제", confirmText: "삭제", danger: true }
  );
  if (!confirmed) return;

  try {
    await deleteDoc(doc(db, "platformUpdates", update.id));
    await writeUpdateAudit("update_delete", update, `${update.date} 업데이트 삭제`);
    await loadUpdates();
    renderManageList();
  } catch (error) {
    console.error(error);
    await showNotice(firebaseErrorMessage(error, "업데이트 삭제에 실패했습니다."));
  }
}

async function loadUpdates() {
  if (!currentProfile) return;
  try {
    const ref = collection(db, "platformUpdates");
    const snap = isUpdateOwner()
      ? await getDocs(ref)
      : await getDocs(query(ref, where("published", "==", true)));
    managedUpdates = snap.docs.map((item) => ({ id: item.id, ...item.data() }));
  } catch (error) {
    console.error("업데이트 조회 실패", error);
    managedUpdates = [];
  }
  rebuildVisibleUpdates();
  renderUpdateList();
  setUnreadBadgeVisible(isLatestUpdateInBadgeWindow());
  if (isUpdateOwner()) renderManageList();
}

function openUpdateModal() {
  const modal = createUpdateModal();
  document.getElementById("updateNewsView")?.classList.remove("hidden");
  document.getElementById("updateManageView")?.classList.add("hidden");
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
}

function closeUpdateModal() {
  const modal = document.getElementById("updateNewsModal");
  if (!modal) return;
  modal.classList.add("hidden");
  document.body.classList.remove("modal-open");
}

function openManageView() {
  if (!isUpdateOwner()) return;
  document.getElementById("updateNewsView").classList.add("hidden");
  document.getElementById("updateManageView").classList.remove("hidden");
  if (!editingUpdateId) resetManageForm();
  renderManageList();
}

function openNewsView() {
  document.getElementById("updateManageView").classList.add("hidden");
  document.getElementById("updateNewsView").classList.remove("hidden");
  resetManageForm();
}

function bindUi() {
  if (initialized) return;
  const button = createUpdateButton();
  const modal = createUpdateModal();
  if (!button || !modal) return;

  button.addEventListener("click", openUpdateModal);
  modal.querySelectorAll("[data-close-update-modal]").forEach((element) => element.addEventListener("click", closeUpdateModal));
  document.getElementById("updateManageButton").addEventListener("click", openManageView);
  document.getElementById("updateManageBack").addEventListener("click", openNewsView);
  document.getElementById("updateManageCancel").addEventListener("click", resetManageForm);
  document.getElementById("updateManageForm").addEventListener("submit", saveManagedUpdate);

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !modal.classList.contains("hidden")) closeUpdateModal();
  });
  initialized = true;
}

bindUi();

onAuthStateChanged(auth, async (user) => {
  if (!user) return;
  try {
    const profileSnap = await getDoc(doc(db, "users", user.uid));
    currentProfile = profileSnap.exists() ? { uid: user.uid, ...profileSnap.data() } : null;
    document.getElementById("updateManageButton")?.classList.toggle("hidden", !isUpdateOwner());
    await loadUpdates();
  } catch (error) {
    console.error("업데이트 초기화 실패", error);
    currentProfile = null;
    managedUpdates = [];
    rebuildVisibleUpdates();
    renderUpdateList();
    setUnreadBadgeVisible(isLatestUpdateInBadgeWindow());
  }
});
