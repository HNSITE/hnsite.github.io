import { auth } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { firebaseErrorMessage } from "./error-messages.js";
import { initChannelMemberApproval } from "./channel-members.js";
import { initDeveloperChannelTools } from "./developer-channel-tools.js";
import { initChannelOwnerTools } from "./channel-owner-tools.js";
import { setTopbarContext } from "./topbar-menu.js";
import {
  displayRole,
  isChannelManager,
  isDeveloper,
  isMemberPending,
  loadCurrentChannelContext,
  loadPlatformProfile,
  watchCurrentChannelAccess
} from "./channel-context.js";

/*
 * 사용설명서는 로그인한 뒤, 승인된 채널 안에서만 연다.
 * 관리자(소유자·관리자·개발자)는 관리자 설명서를, 일반 사용자는 일반 사용자 설명서를 본다.
 * 일반 사용자는 관리자 설명서 내용을 내려받지도 않는다.
 */

let stopChannelAccessWatcher = null;
let scrollSpy = null;
let updateQueued = false;

const loadingPanel = document.getElementById("loadingPanel");
const manualContent = document.getElementById("manualContent");
const manualDoc = document.getElementById("manualDoc");
const manualToc = document.getElementById("manualToc");
const manualRole = document.getElementById("manualRole");
const manualSwitch = document.getElementById("manualSwitch");

const VIEW_LABEL = {
  admin: "관리자 설명서",
  user: "일반 사용자 설명서"
};

const contentCache = {};

async function loadParts(view) {
  if (!contentCache.common) contentCache.common = await import("./manual-common.js");
  if (!contentCache[view]) {
    contentCache[view] = await import(view === "admin" ? "./manual-admin.js" : "./manual-user.js");
  }
  return { common: contentCache.common, role: contentCache[view] };
}

function buildHtml(view, { common, role }) {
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

function buildToc() {
  const headings = [...manualDoc.querySelectorAll("h2, h3")];
  manualToc.innerHTML = "";

  headings.forEach((heading, index) => {
    heading.id = `m-${index + 1}`;
    const link = document.createElement("a");
    link.href = `#${heading.id}`;
    link.className = heading.tagName === "H2" ? "toc-h2" : "toc-h3";
    link.textContent = heading.textContent;
    manualToc.appendChild(link);
  });

  const links = new Map([...manualToc.querySelectorAll("a")].map((a) => [a.getAttribute("href").slice(1), a]));

  // 화면 위쪽 가까이에 지나간 제목 중 가장 아래의 것을 차례에서 켠다.
  const update = () => {
    updateQueued = false;
    const line = window.innerHeight * 0.3;
    let current = headings[0];
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= line) current = heading;
      else break;
    }
    links.forEach((link, id) => link.classList.toggle("on", id === current?.id));
  };

  if (scrollSpy) {
    window.removeEventListener("scroll", scrollSpy);
    window.removeEventListener("resize", scrollSpy);
  }
  scrollSpy = () => {
    if (updateQueued) return;
    updateQueued = true;
    requestAnimationFrame(update);
  };
  window.addEventListener("scroll", scrollSpy, { passive: true });
  window.addEventListener("resize", scrollSpy);
  update();
}

async function showView(view) {
  const parts = await loadParts(view);
  manualDoc.innerHTML = buildHtml(view, parts);
  manualRole.textContent = VIEW_LABEL[view];
  buildToc();

  manualSwitch.querySelectorAll("button").forEach((button) => {
    button.setAttribute("aria-pressed", button.dataset.view === view ? "true" : "false");
  });

  window.scrollTo({ top: 0 });
}

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("./index.html");

  try {
    const profile = await loadPlatformProfile(user);
    const context = await loadCurrentChannelContext(user, profile);

    // 승인을 기다리는 사람은 설명서 대신 승인 대기 화면으로 보낸다.
    if (!isDeveloper(profile) && isMemberPending(context.member)) {
      return location.replace("./app.html");
    }

    setTopbarContext({ user, profile, context });
    await initDeveloperChannelTools(user, profile, context);
    initChannelOwnerTools(user, profile, context);
    stopChannelAccessWatcher?.();
    stopChannelAccessWatcher = watchCurrentChannelAccess(user, profile, context);
    initChannelMemberApproval(context);

    document.getElementById("userEmail").textContent = user.email || "";
    document.getElementById("currentChannelName").textContent = context.channel.name || "HNSITE";
    const roleBadge = document.getElementById("roleBadge");
    roleBadge.textContent = displayRole(context);
    roleBadge.dataset.role = isDeveloper(profile) ? "developer" : context.member.role;

    const manager = isChannelManager(context);
    manualSwitch.classList.toggle("hidden", !manager);

    await showView(manager ? "admin" : "user");

    if (manager) {
      manualSwitch.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-view]");
        if (button) showView(button.dataset.view);
      });
    }

    loadingPanel.classList.add("hidden");
    manualContent.classList.remove("hidden");
    // 화면이 나타난 뒤에 차례의 켜진 곳을 다시 맞춘다.
    scrollSpy?.();
  } catch (error) {
    console.error(error);
    if (["NO_CHANNEL", "CHANNEL_NOT_FOUND", "CHANNEL_INACTIVE"].includes(error.code)) {
      return location.replace("./channels.html");
    }
    loadingPanel.innerHTML = `<h2>접근할 수 없습니다.</h2><p>${firebaseErrorMessage(error, error.message || "설명서를 열 수 없습니다.")}</p><a class="service-button inline-button" href="./app.html">메인으로 돌아가기</a>`;
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  stopChannelAccessWatcher?.();
  await signOut(auth);
  location.replace("./index.html");
});
