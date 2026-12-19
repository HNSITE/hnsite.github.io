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
    date: "2026.12.13",
    title: "킬내기 명단·티어를 가로로 보고, 티어 없는 사람에게 점수를 줄 수 있어요",
    items: [
      "명단·티어가 티어마다 한 줄로 가로로 나옵니다.",
      "티어가 없는 사람도 목표 점수와 사망 감점을 따로 정할 수 있습니다.",
      "회차 규칙에서 승부 방식을 목표 달성 또는 점수만 비교 중에서 고를 수 있습니다."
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
      "참가하는 사람만 티어 줄에 나오고, 참가하지 않는 사람은 맨 아래 불참 줄에 접혀 있습니다.",
      "자리별 뽑기가 생겼습니다. 1번 자리, 2번 자리 순서대로 팀을 채울 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218-board",
    date: "2026.12.16",
    title: "방송 화면에서 개인 순위가 빠졌어요",
    items: [
      "방송 화면에는 팀 순위만 나옵니다.",
      "세로 방송 화면에도 목표를 이룬 팀에 '달성' 표시가 나옵니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218-list",
    date: "2026.12.10",
    title: "채널 목록과 플랫폼 관리를 보기 쉽게 다듬었어요",
    items: [
      "채널 카드에 이름, 내 역할, 쓰는 기능이 한 줄로 보이고, 최근에 들어간 채널이 위로 옵니다.",
      "플랫폼 관리의 채널 표에 멤버 수, 최근 활동, 생성일이 생겼고 처리할 일이 있는 채널이 위로 옵니다.",
      "개발자 메뉴 이름이 관리자로 바뀌었고, 사람마다 역할이 보입니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218-plan",
    date: "2026.12.07",
    title: "채널에 무료와 유료 등급이 생겼어요",
    items: [
      "채널이 무료와 유료로 나뉘고, 팀·회차·빙고방·멤버 수 한도가 다릅니다.",
      "티어 균형 팀 짜기, 경매 교체, 자유 텍스트 빙고, 빙고 사진은 유료 채널에서 씁니다.",
      "소유자와 관리자는 관리 메뉴의 요금제에서 비교표를 보고 유료를 신청할 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261218",
    date: "2026.12.04",
    title: "팀 짜기와 화면이 더 편해졌어요",
    items: [
      "티어 균형 팀 짜기와 남은 사람만 채우기가 팀 점수 차이를 훨씬 작게 맞춥니다.",
      "브라우저를 닫았다가 다시 열어도 로그인 상태가 유지됩니다.",
      "OBS 방송 주소가 2개로 줄었고, 방송에 보여 줄 화면과 배치는 사이트에서 고를 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20261217",
    date: "2026.12.01",
    title: "킬내기가 추가되고 화면이 새로워졌어요",
    items: [
      "채널에서 킬내기를 쓸 수 있습니다. 경기 현황, 팀 보기, 내 팀 시트, 기록·전적 화면이 있습니다.",
      "내 팀 시트에 킬·딜·사망·치킨·봇킬을 입력하면 점수와 순위가 바로 계산됩니다.",
      "관리자는 회차를 만들고 참가자를 고른 뒤 티어 균형 또는 완전 랜덤으로 팀을 짤 수 있습니다.",
      "방송 순위표를 OBS 화면에 띄울 수 있습니다.",
      "컴퓨터 화면이 왼쪽 메뉴 구조로 바뀌었고, 밝은 화면과 어두운 화면을 고를 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260819",
    date: "2026.08.19",
    title: "알파벳 빙고 무작위 배치가 더 편해졌어요",
    items: [
      "알파벳 빙고의 무작위 배치를 방을 만들기 전에 미리 보고, 다시 섞어 고를 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260814",
    date: "2026.08.14",
    title: "화면과 이용 편의성이 더 좋아졌어요",
    items: [
      "브라우저를 다시 열어도 로그인 상태가 더 안정적으로 유지됩니다.",
      "상단 메뉴가 간결해졌고, 자주 쓰는 채널을 즐겨찾기에 등록할 수 있습니다.",
      "채널 이름이 들어간 공유 링크로 간편하게 초대할 수 있습니다.",
      "사용자명과 채널 이름·프로필 사진을 직접 바꿀 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260813",
    date: "2026.08.13",
    title: "채널 이용과 사용자 관리가 개선됐어요",
    items: [
      "채널 가입은 소유자 또는 관리자의 승인 후 이용할 수 있습니다.",
      "채널 사용자 관리에서 가입 승인과 사용 중인 사용자를 확인할 수 있습니다.",
      "채널마다 빙고·킬내기 중 제공되는 기능이 다를 수 있습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260812",
    date: "2026.08.12",
    title: "빙고 기능과 편의성이 더 좋아졌어요",
    items: [
      "숫자 빙고 외에 알파벳 빙고와 자유 텍스트 빙고를 만들 수 있습니다.",
      "빙고판 전체 선택·해제와 실행 취소, 완성 빙고 수와 치킨 수량 확인을 쓸 수 있습니다.",
      "방 종료 결과 보관, 방장 위임, 방 복제, 초대 링크·QR 코드를 쓸 수 있습니다.",
      "방 목록 검색·필터·즐겨찾기가 추가되었습니다."
    ],
    published: true,
    fallback: true
  },
  {
    id: "fallback-20260811",
    date: "2026.08.11",
    title: "빙고방 이용 기능이 개선됐어요",
    items: [
      "체크한 빙고 칸이 새로고침해도 그대로 유지됩니다.",
      "방장이 참가자를 추가하거나 제외할 수 있습니다.",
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
