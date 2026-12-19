const nav = document.querySelector(".topbar-user");
const header = nav?.closest(".app-topbar");

const MANUAL_URL = "./manual.html";

// 관리 메뉴는 두 묶음이다. 이 채널에만 해당하는 것과, 플랫폼 전체를 다루는 것(개발자에게만 생긴다).
// 플랫폼 관리는 넓은 화면에서 왼쪽 메뉴에 따로 있으므로, 이 메뉴의 두 번째 묶음은 좁은 화면에서만 보인다.
const CHANNEL_ACTION_IDS = [
  "adminDashboardButton",
  "channelMemberApprovalButton",
  "pricingLink",
  "channelOwnerSettingsButton",
  "channelShareButton"
];

const PLATFORM_ACTION_IDS = [
  "globalAdminLink"
];

const MANAGE_GROUPS = [
  { id: "topbarManageChannelGroup", label: "이 채널", ids: CHANNEL_ACTION_IDS },
  { id: "topbarManagePlatformGroup", label: "플랫폼 전체", ids: PLATFORM_ACTION_IDS }
];

const MANAGE_ACTION_IDS = [...CHANNEL_ACTION_IDS, ...PLATFORM_ACTION_IDS];

const MANAGE_BADGE_IDS = [
  "channelMemberPendingBadge",
  "adminPendingBadge"
];

const WIDE_SCREEN = "(min-width: 1024px)";

let currentProfile = null;
let currentContext = null;
let currentUser = null;
let observer = null;
let syncQueued = false;
let observerRunning = false;
let manualPanelApi = null;
let manualPanelChecked = false;

const OBSERVER_OPTIONS = {
  childList: true,
  subtree: true,
  attributes: true,
  characterData: true,
  attributeFilter: ["class", "aria-hidden"]
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function roleLabel() {
  if (
    currentProfile?.platformRole === "developer" ||
    currentProfile?.role === "developer"
  ) {
    return currentProfile.platformTitle === "admin" ? "플랫폼 관리자" : "개발자";
  }

  const role = currentContext?.member?.role;
  return {
    owner: "소유자",
    admin: "관리자",
    member: "멤버"
  }[role] || "사용자";
}

function profileName() {
  return (
    currentProfile?.name ||
    currentUser?.displayName ||
    currentUser?.email?.split("@")[0] ||
    "내 정보"
  );
}

function profileEmail() {
  return currentUser?.email || currentProfile?.email || "";
}

function currentPathName() {
  return location.pathname.split("/").pop() || "index.html";
}

function featureLinks() {
  if (!currentContext?.channel) return [];

  const memberStatus = currentContext?.member?.status;
  const developer =
    currentProfile?.platformRole === "developer" ||
    currentProfile?.role === "developer";
  const approved = developer || ["approved", "active"].includes(memberStatus);

  const links = [
    { href: "./app.html", label: "홈", key: "app" }
  ];
  const me = { href: "#", label: "내 정보", key: "me" };

  if (approved && currentContext.channel.bingoEnabled === true) {
    links.push({ href: "./bingo.html", label: "빙고", key: "bingo" });
  }

  if (approved && currentContext.channel.killEnabled === true) {
    links.push({ href: "./kill.html", label: "킬내기", key: "kill" });
  }

  links.push(me);
  return links;
}

function isDeveloperProfile() {
  return currentProfile?.platformRole === "developer" || currentProfile?.role === "developer";
}

// 처리하지 않은 신청 수(채널 생성 신청 + 유료 신청). 개발자 도구가 계속 지켜보며 알려 준다.
function adminPendingCount() {
  const pending = window.hnsiteAdminPending || {};
  return (pending.creation || 0) + (pending.plan || 0);
}

function pendingBadgeText() {
  const count = adminPendingCount();
  return count > 99 ? "99+" : String(count);
}

function activeKey() {
  const path = currentPathName();
  if (path === "admin.html") return "admin";
  if (path === "bingo.html" || path === "bingo-room.html") return "bingo";
  if (path === "kill.html") return "kill";
  if (path === "app.html") return "app";
  if (path === "channels.html") return "channels";
  return "";
}

function ensureShell() {
  if (!nav || !header) return null;

  if (!document.getElementById("topbarChannelWrap")) {
    const channelWrap = document.createElement("div");
    channelWrap.id = "topbarChannelWrap";
    channelWrap.className = "topbar-dropdown topbar-channel-wrap hidden";
    channelWrap.innerHTML = `
      <button id="topbarChannelTrigger" class="topbar-compact-trigger topbar-channel-trigger" type="button" aria-expanded="false">
        <span id="topbarChannelAvatar" class="topbar-channel-dot" aria-hidden="true">
          <img id="topbarChannelImage" class="topbar-avatar-image hidden" alt="" />
          <span id="topbarChannelFallback">H</span>
        </span>
        <span id="topbarChannelLabel" class="topbar-trigger-label">채널</span>
        <span class="topbar-caret" aria-hidden="true">⌄</span>
      </button>
      <div id="topbarChannelMenu" class="topbar-dropdown-menu topbar-channel-dropdown hidden">
        <div class="topbar-dropdown-heading">
          <small>현재 채널</small>
          <strong id="topbarChannelMenuName">-</strong>
        </div>
        <a class="topbar-dropdown-action" href="./channels.html">채널 변경</a>
      </div>
    `;
    nav.insertBefore(channelWrap, nav.firstChild);
  }

  if (!document.getElementById("topbarPrimaryLinks")) {
    const primary = document.createElement("div");
    primary.id = "topbarPrimaryLinks";
    primary.className = "topbar-primary-links";
    const channelWrap = document.getElementById("topbarChannelWrap");
    channelWrap.insertAdjacentElement("afterend", primary);
  }

  if (!document.getElementById("topbarPlatformLinks")) {
    const platform = document.createElement("div");
    platform.id = "topbarPlatformLinks";
    platform.className = "topbar-platform-links hidden";
    document.getElementById("topbarPrimaryLinks").insertAdjacentElement("afterend", platform);
  }

  if (!document.getElementById("topbarUpdateSlot")) {
    const updateSlot = document.createElement("div");
    updateSlot.id = "topbarUpdateSlot";
    updateSlot.className = "topbar-update-slot";
    nav.appendChild(updateSlot);
  }

  const manualSlot = document.getElementById("topbarUpdateSlot");
  if (manualSlot && !document.getElementById("manualLink")) {
    const manualLink = document.createElement("a");
    manualLink.id = "manualLink";
    // 채널에 들어온 뒤에만 보인다. 채널 정보가 정해지면 renderContext가 보여 준다.
    manualLink.className = "manual-link hidden";
    manualLink.href = MANUAL_URL;
    manualLink.textContent = "사용설명서";
    manualLink.addEventListener("click", onManualLinkClick);
    manualSlot.insertBefore(manualLink, manualSlot.firstChild);
  }

  if (!document.getElementById("topbarManageWrap")) {
    const manageWrap = document.createElement("div");
    manageWrap.id = "topbarManageWrap";
    manageWrap.className = "topbar-dropdown topbar-manage-wrap hidden";
    manageWrap.innerHTML = `
      <button id="topbarManageTrigger" class="topbar-compact-trigger" type="button" aria-expanded="false">
        <span>관리</span>
        <span id="topbarManageBadge" class="topbar-count-badge hidden">0</span>
        <span class="topbar-caret" aria-hidden="true">⌄</span>
      </button>
      <div id="topbarManageMenu" class="topbar-dropdown-menu topbar-manage-menu hidden"></div>
    `;
    nav.appendChild(manageWrap);
  }

  if (!document.getElementById("topbarProfileWrap")) {
    const profileWrap = document.createElement("div");
    profileWrap.id = "topbarProfileWrap";
    profileWrap.className = "topbar-dropdown topbar-profile-wrap";
    profileWrap.innerHTML = `
      <button id="topbarProfileTrigger" class="topbar-compact-trigger topbar-profile-trigger" type="button" aria-expanded="false">
        <span id="topbarProfileInitial" class="topbar-profile-initial" aria-hidden="true">
          <img id="topbarProfileImage" class="topbar-avatar-image hidden" alt="" />
          <span id="topbarProfileFallback">H</span>
        </span>
        <span id="topbarProfileName" class="topbar-trigger-label">내 정보</span>
        <span class="topbar-caret" aria-hidden="true">⌄</span>
      </button>
      <div id="topbarProfileMenu" class="topbar-dropdown-menu topbar-profile-menu hidden">
        <div class="topbar-profile-meta">
          <strong id="topbarProfileMenuName">내 정보</strong>
          <span id="topbarProfileMenuEmail"></span>
          <small id="topbarProfileMenuRole"></small>
        </div>
        <div id="topbarProfileActions" class="topbar-profile-actions"></div>
        <button class="topbar-dropdown-action" data-theme-toggle type="button"></button>
        <button id="topbarLogoutProxy" class="topbar-dropdown-action topbar-logout-action" type="button">로그아웃</button>
      </div>
    `;
    nav.appendChild(profileWrap);
    window.hnsiteThemeLabel?.(profileWrap.querySelector("[data-theme-toggle]"));
  }

  if (!document.getElementById("topbarMobileToggle")) {
    const mobileToggle = document.createElement("button");
    mobileToggle.id = "topbarMobileToggle";
    mobileToggle.className = "topbar-mobile-toggle";
    mobileToggle.type = "button";
    mobileToggle.setAttribute("aria-label", "메뉴 열기");
    mobileToggle.setAttribute("aria-expanded", "false");
    mobileToggle.innerHTML = '<span aria-hidden="true">☰</span>';
    header.appendChild(mobileToggle);
  }

  bindShellEvents();
  syncTopbar();
  return nav;
}

function bindShellEvents() {
  if (!nav || nav.dataset.topbarBound === "1") return;
  nav.dataset.topbarBound = "1";

  const pairs = [
    ["topbarChannelTrigger", "topbarChannelMenu"],
    ["topbarManageTrigger", "topbarManageMenu"],
    ["topbarProfileTrigger", "topbarProfileMenu"]
  ];

  pairs.forEach(([triggerId, menuId]) => {
    document.getElementById(triggerId)?.addEventListener("click", (event) => {
      event.stopPropagation();
      const trigger = document.getElementById(triggerId);
      const menu = document.getElementById(menuId);
      const opening = menu?.classList.contains("hidden");
      closeDropdowns();
      if (opening && menu && trigger) {
        menu.classList.remove("hidden");
        trigger.setAttribute("aria-expanded", "true");
      }
    });
  });

  document.getElementById("topbarMobileToggle")?.addEventListener("click", () => {
    const opening = !header.classList.contains("topbar-mobile-open");
    header.classList.toggle("topbar-mobile-open", opening);
    const toggle = document.getElementById("topbarMobileToggle");
    toggle?.setAttribute("aria-expanded", opening ? "true" : "false");
    if (!opening) closeDropdowns();
  });

  document.getElementById("topbarLogoutProxy")?.addEventListener("click", () => {
    closeAllMenus();
    document.getElementById("logoutButton")?.click();
  });

  document.getElementById("topbarManageMenu")?.addEventListener("click", (event) => {
    if (event.target.closest("button,a")) {
      setTimeout(closeAllMenus, 0);
    }
  });

  document.getElementById("topbarProfileActions")?.addEventListener("click", (event) => {
    if (event.target.closest("button,a")) {
      setTimeout(closeAllMenus, 0);
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".app-topbar")) closeAllMenus();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeAllMenus();
  });
}

function closeDropdowns() {
  [
    ["topbarChannelTrigger", "topbarChannelMenu"],
    ["topbarManageTrigger", "topbarManageMenu"],
    ["topbarProfileTrigger", "topbarProfileMenu"]
  ].forEach(([triggerId, menuId]) => {
    document.getElementById(menuId)?.classList.add("hidden");
    document.getElementById(triggerId)?.setAttribute("aria-expanded", "false");
  });
}

function closeAllMenus() {
  closeDropdowns();
  header?.classList.remove("topbar-mobile-open");
  document.getElementById("topbarMobileToggle")?.setAttribute("aria-expanded", "false");
}

function renderPrimaryLinks() {
  const container = document.getElementById("topbarPrimaryLinks");
  if (!container) return;

  const active = activeKey();
  const links = featureLinks();

  // 위 메뉴에는 화면으로 이동하는 항목만 둔다. '내 정보'는 오른쪽 내 이름 메뉴에 있다.
  const pages = links.filter((item) => item.key !== "me");
  // 채널을 고르는 화면에는 채널 기능 메뉴가 없으므로 현재 위치만 보여 준다.
  if (!pages.length && currentPathName() === "channels.html") {
    pages.push({ href: "./channels.html", label: "채널", key: "channels" });
  }
  container.innerHTML = pages
    .map((item) => `
      <a
        class="topbar-primary-link${active === item.key ? " active" : ""}"
        href="${item.href}"
      ><svg aria-hidden="true" viewBox="0 0 24 24">${NAV_ICONS[item.key]}</svg>${escapeHtml(item.label)}</a>
    `)
    .join("");

  container.classList.toggle("hidden", pages.length === 0);
  renderBottomNav(links, active);
}

// 개발자에게만 보이는 '플랫폼 관리' 항목. 채널 기능 메뉴(홈·빙고·킬내기)와 따로 두고, 처리할 신청 수를 옆에 보여 준다.
function renderPlatformLink() {
  const container = document.getElementById("topbarPlatformLinks");
  if (!container) return;

  const developer = isDeveloperProfile();
  container.classList.toggle("hidden", !developer);
  if (!developer) {
    container.innerHTML = "";
    return;
  }

  const count = adminPendingCount();
  container.innerHTML = `
    <a class="topbar-primary-link platform${activeKey() === "admin" ? " active" : ""}" href="./admin.html"><svg aria-hidden="true" viewBox="0 0 24 24">${NAV_ICONS.admin}</svg>플랫폼 관리${count ? `<span class="topbar-count-badge">${pendingBadgeText()}</span>` : ""}</a>
  `;
}

const NAV_ICONS = {
  app: '<path d="M3 11l9-8 9 8v10h-6v-6H9v6H3z"/>',
  bingo: '<path d="M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18"/>',
  kill: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  channels: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  admin: '<path d="M4 6h8M18 6h2M4 12h2M12 12h8M4 18h10M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>'
};

// 휴대폰에서 화면 아래에 두는 메뉴. 내용은 위 메뉴와 같다.
function renderBottomNav(links, active) {
  let bar = document.getElementById("bottomNav");
  if (!bar) {
    bar = document.createElement("nav");
    bar.id = "bottomNav";
    bar.className = "bottom-nav";
    bar.setAttribute("aria-label", "주 메뉴");
    document.body.appendChild(bar);
    bar.addEventListener("click", (event) => {
      if (!event.target.closest("button")) return;
      event.stopPropagation();
      const menu = document.getElementById("topbarProfileMenu");
      const opening = menu?.classList.contains("hidden");
      closeDropdowns();
      if (opening) menu.classList.remove("hidden");
    });
  }

  const inner = (item) => `<svg aria-hidden="true" viewBox="0 0 24 24">${NAV_ICONS[item.key]}</svg>${escapeHtml(item.label)}`;
  bar.innerHTML = links
    .map((item) => item.key === "me"
      ? `<button type="button">${inner(item)}</button>`
      : `<a href="${item.href}"${active === item.key ? ' class="active" aria-current="page"' : ""}>${inner(item)}</a>`)
    .join("");
  document.body.classList.toggle("has-bottom-nav", links.length > 0);
}

function renderContext() {
  const channelWrap = document.getElementById("topbarChannelWrap");
  const channelName = currentContext?.channel?.name || "";
  const channelPhotoURL = currentContext?.channel?.photoURL || "";

  if (channelWrap) {
    channelWrap.classList.toggle("hidden", !channelName);
  }

  if (channelName) {
    const label = document.getElementById("topbarChannelLabel");
    const menuName = document.getElementById("topbarChannelMenuName");
    setTextIfChanged(label, channelName);
    setTextIfChanged(menuName, channelName);
  }

  renderAvatar(
    "topbarChannelImage",
    "topbarChannelFallback",
    channelPhotoURL,
    channelName.trim().charAt(0).toUpperCase() || "H"
  );

  renderPrimaryLinks();
  renderPlatformLink();
  renderProfile();
  renderManualLink();
}

// 사용설명서는 승인된 채널 안에서만 보여 준다. (개발자는 어느 채널에서나)
// manager: 관리자 설명서를 볼 수 있는 사람(소유자·관리자·개발자)
function manualAccess() {
  const developer =
    currentProfile?.platformRole === "developer" ||
    currentProfile?.role === "developer";
  const approved =
    developer || ["approved", "active"].includes(currentContext?.member?.status);

  return {
    allowed: Boolean(currentContext?.channel && approved),
    manager: developer || (approved && ["owner", "admin"].includes(currentContext?.member?.role))
  };
}

// 넓은 화면에서는 설명서를 오른쪽 패널로 열고, 좁은 화면에서는 설명서 화면으로 이동한다.
function canDockManual() {
  return currentPathName() !== "manual.html" && window.matchMedia("(min-width: 1024px)").matches;
}

async function loadManualPanel() {
  manualPanelApi ||= await import("./manual-panel.js");
  return manualPanelApi;
}

async function toggleManualPanel() {
  const { allowed, manager } = manualAccess();
  if (!allowed) return;

  const panel = await loadManualPanel();
  if (panel.isManualPanelOpen()) {
    panel.closeManualPanel();
  } else {
    await panel.openManualPanel({ manager });
  }
}

function onManualLinkClick(event) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (!canDockManual()) return;

  event.preventDefault();
  // 패널을 열지 못하면 설명서 화면으로 이동한다.
  toggleManualPanel().catch(() => {
    location.href = MANUAL_URL;
  });
}

// 다른 화면으로 옮겨 왔을 때, 패널을 열어 둔 채였다면 다시 연다.
function restoreManualPanel(manager) {
  if (!canDockManual()) return;

  let saved = null;
  try {
    saved = JSON.parse(sessionStorage.getItem("hnsite:manual-panel") || "null");
  } catch {
    return;
  }
  if (!saved?.open) return;

  loadManualPanel()
    .then((panel) => panel.openManualPanel({ manager, restore: true }))
    .catch(() => {});
}

function renderManualLink() {
  const link = document.getElementById("manualLink");
  if (!link) return;

  const { allowed, manager } = manualAccess();
  link.classList.toggle("hidden", !allowed);

  if (currentPathName() === "manual.html") {
    link.setAttribute("aria-current", "page");
  } else {
    link.removeAttribute("aria-current");
  }

  if (manualPanelApi) {
    manualPanelApi.syncManualPanelAccess({ allowed, manager });
  }

  if (allowed && !manualPanelChecked) {
    manualPanelChecked = true;
    restoreManualPanel(manager);
  }
}

function setTextIfChanged(element, value) {
  if (!element) return;
  const next = String(value ?? "");
  if (element.textContent !== next) {
    element.textContent = next;
  }
}

function renderAvatar(imageId, fallbackId, photoURL, fallbackText = "H") {
  const image = document.getElementById(imageId);
  const fallback = document.getElementById(fallbackId);
  if (!image || !fallback) return;

  const url = String(photoURL || "").trim();
  const fallbackValue = String(fallbackText || "H").trim().charAt(0).toUpperCase() || "H";
  setTextIfChanged(fallback, fallbackValue);

  if (!url) {
    image.removeAttribute("src");
    image.classList.add("hidden");
    fallback.classList.remove("hidden");
    return;
  }

  if (image.getAttribute("src") !== url) {
    image.src = url;
  }
  image.classList.remove("hidden");
  fallback.classList.add("hidden");

  image.onerror = () => {
    image.classList.add("hidden");
    fallback.classList.remove("hidden");
  };
}

function renderProfile() {
  const name = profileName();
  const email = profileEmail();
  const role = roleLabel();
  const initial = name.trim().charAt(0).toUpperCase() || "H";
  const profilePhotoURL = currentUser?.photoURL || currentProfile?.photoURL || "";

  setTextIfChanged(document.getElementById("topbarProfileName"), name);
  renderAvatar(
    "topbarProfileImage",
    "topbarProfileFallback",
    profilePhotoURL,
    initial
  );
  setTextIfChanged(document.getElementById("topbarProfileMenuName"), name);
  setTextIfChanged(document.getElementById("topbarProfileMenuEmail"), email);
  setTextIfChanged(document.getElementById("topbarProfileMenuRole"), role);
}

function isActionVisible(element) {
  return Boolean(
    element &&
    !element.classList.contains("hidden") &&
    element.getAttribute("aria-hidden") !== "true"
  );
}

// 좁은 화면에서 관리 메뉴로 플랫폼 관리에 들어가는 항목. 개발자에게만 있다.
function ensureAdminLink(manageMenu) {
  let link = document.getElementById("globalAdminLink");

  if (!isDeveloperProfile()) {
    link?.remove();
    return;
  }

  if (!link && manageMenu) {
    link = document.createElement("a");
    link.id = "globalAdminLink";
    link.href = "./admin.html";
    link.innerHTML = '플랫폼 관리 <span id="adminPendingBadge" class="channel-request-badge hidden">0</span>';
    manageMenu.appendChild(link);
  }

  const badge = document.getElementById("adminPendingBadge");
  if (badge) {
    setTextIfChanged(badge, pendingBadgeText());
    badge.classList.toggle("hidden", adminPendingCount() === 0);
  }
}

function syncKnownActions() {
  if (!nav) return;

  const manageMenu = document.getElementById("topbarManageMenu");
  const profileActions = document.getElementById("topbarProfileActions");
  const updateSlot = document.getElementById("topbarUpdateSlot");

  ensureAdminLink(manageMenu);

  MANAGE_GROUPS.forEach((group) => {
    if (!manageMenu) return;
    let box = document.getElementById(group.id);
    if (!box) {
      box = document.createElement("div");
      box.id = group.id;
      box.className = "topbar-manage-group hidden";
      const title = document.createElement("p");
      title.className = "topbar-manage-label";
      title.textContent = group.label;
      box.appendChild(title);
      manageMenu.appendChild(box);
    }

    group.ids.forEach((id, index) => {
      const action = document.getElementById(id);
      if (!action) return;
      action.dataset.topbarOrder = String(index);
      action.style.order = String(index + 1);
      action.classList.add("topbar-dropdown-action");
      if (action.parentElement !== box) box.appendChild(action);
    });

    // 보이는 메뉴가 하나도 없으면 묶음 이름도 감춘다.
    const anyShown = group.ids.some((id) => isActionVisible(document.getElementById(id)));
    box.classList.toggle("hidden", !anyShown);
  });

  const profileButton = document.getElementById("profileManageButton");
  if (profileButton && profileActions) {
    profileButton.classList.add("topbar-dropdown-action");
    if (profileButton.parentElement !== profileActions) {
      profileActions.appendChild(profileButton);
    }
  }

  const updateButton = document.getElementById("updateNewsButton");
  if (updateButton && updateSlot && updateButton.parentElement !== updateSlot) {
    updateSlot.appendChild(updateButton);
  }

  // 넓은 화면에서는 플랫폼 관리가 왼쪽 메뉴에 따로 있으므로, 이 메뉴에는 채널 항목만 센다.
  const wide = window.matchMedia(WIDE_SCREEN).matches;
  const visibleManageActions = (wide ? CHANNEL_ACTION_IDS : MANAGE_ACTION_IDS)
    .map((id) => document.getElementById(id))
    .filter(isActionVisible);

  document
    .getElementById("topbarManageWrap")
    ?.classList.toggle("hidden", visibleManageActions.length === 0);

  syncManageBadge();
}

function syncManageBadge() {
  const badge = document.getElementById("topbarManageBadge");
  if (!badge) return;

  let count = 0;
  const wide = window.matchMedia(WIDE_SCREEN).matches;
  MANAGE_BADGE_IDS.forEach((id) => {
    if (wide && id === "adminPendingBadge") return;
    const item = document.getElementById(id);
    if (!item || item.classList.contains("hidden")) return;
    const value = Number.parseInt(item.textContent, 10);
    if (Number.isFinite(value)) count += value;
  });

  setTextIfChanged(badge, count > 99 ? "99+" : String(count));
  badge.classList.toggle("hidden", count <= 0);
}

function syncLegacyText() {
  if (currentContext?.channel?.name) return;

  const channelName = document.getElementById("currentChannelName")?.textContent?.trim();
  if (channelName) {
    const wrap = document.getElementById("topbarChannelWrap");
    wrap?.classList.remove("hidden");
    const label = document.getElementById("topbarChannelLabel");
    const menuName = document.getElementById("topbarChannelMenuName");
    setTextIfChanged(label, channelName);
    setTextIfChanged(menuName, channelName);
  }
}

function observeNav() {
  if (!nav || !observer || observerRunning) return;
  observer.observe(nav, OBSERVER_OPTIONS);
  observerRunning = true;
}

function pauseObserver() {
  if (!observer || !observerRunning) return;
  observer.disconnect();
  observer.takeRecords();
  observerRunning = false;
}

function syncTopbar() {
  if (!nav) return;

  // topbar-menu 자체가 DOM을 수정할 때 MutationObserver가 다시
  // syncTopbar를 호출하는 무한 루프가 생기지 않도록 잠시 감시를 멈춘다.
  pauseObserver();

  try {
    syncKnownActions();
    syncLegacyText();
    renderProfile();
  } finally {
    observeNav();
  }
}

function scheduleSync() {
  if (syncQueued) return;
  syncQueued = true;

  requestAnimationFrame(() => {
    syncQueued = false;
    syncTopbar();
  });
}

function startObserver() {
  if (!nav) return;

  if (!observer) {
    observer = new MutationObserver(scheduleSync);
  }

  observeNav();
}

export function setTopbarContext({ user = null, profile = null, context = null } = {}) {
  currentUser = user || currentUser;
  currentProfile = profile || currentProfile;
  currentContext = context;
  ensureShell();
  renderContext();
  scheduleSync();
}

export function updateTopbarProfile(profile, user = null) {
  if (profile) {
    currentProfile = {
      ...(currentProfile || {}),
      ...profile
    };
  }

  if (user) {
    currentUser = user;
  }

  ensureShell();
  renderProfile();
  scheduleSync();
}

export function updateTopbarChannel(channel) {
  if (!channel) return;

  currentContext = {
    ...(currentContext || {}),
    channel: {
      ...(currentContext?.channel || {}),
      ...channel
    }
  };

  ensureShell();
  renderContext();
  scheduleSync();
}

export function refreshTopbarMenu() {
  ensureShell();
  scheduleSync();
}

window.addEventListener("hnsite:profile-updated", (event) => {
  updateTopbarProfile(event.detail?.profile || null, event.detail?.user || null);
});

window.addEventListener("hnsite:channel-updated", (event) => {
  updateTopbarChannel(event.detail?.channel || null);
});

// 처리하지 않은 신청 수가 바뀌면 '플랫폼 관리' 옆 숫자를 새로 그린다.
window.addEventListener("hnsite:admin-pending", () => {
  if (!nav) return;
  renderPlatformLink();
  scheduleSync();
});

// 화면 폭이 넓은 쪽과 좁은 쪽을 오가면 관리 메뉴에 보일 항목이 달라진다.
window.matchMedia(WIDE_SCREEN).addEventListener?.("change", () => {
  if (nav) scheduleSync();
});

// 승인을 받으면 곧바로 사용설명서가 보이게 한다.
window.addEventListener("hnsite:membership-updated", () => {
  renderManualLink();
});

// 패널이 열리고 닫힐 때 메뉴의 사용설명서 표시를 맞춘다.
window.addEventListener("hnsite:manual-panel", (event) => {
  document.getElementById("manualLink")?.setAttribute("aria-expanded", event.detail?.open ? "true" : "false");
});

if (nav && header) {
  ensureShell();
  startObserver();
}
