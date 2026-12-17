import {
  auth
} from "./firebase-config.js";

import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";

import {
  initAdminDashboard
} from "./admin-dashboard.js";

import {
  initChannelMemberApproval
} from "./channel-members.js";

import {
  initDeveloperChannelTools
} from "./developer-channel-tools.js";

import {
  initChannelOwnerTools
} from "./channel-owner-tools.js";

import {
  setTopbarContext
} from "./topbar-menu.js";


import {
  firebaseErrorMessage
} from "./error-messages.js";

import {
  initHomeDashboard,
  stopHomeDashboard
} from "./home-dashboard.js";

import {
  accessLabel,
  displayRole,
  isDeveloper,
  isMemberPending,
  loadCurrentChannelContext,
  loadPlatformProfile,
  resolvedFeatureAccess,
  watchCurrentChannelAccess
} from "./channel-context.js";


let stopChannelAccessWatcher = null;
let currentProfile = null;
let currentContext = null;
let currentUser = null;

const loadingPanel =
  document.getElementById(
    "loadingPanel"
  );

const appContent =
  document.getElementById(
    "appContent"
  );


function applyServiceAccess(
  context,
  feature,
  textId,
  buttonId,
  cardId
) {

  const access =
    resolvedFeatureAccess(
      context,
      feature
    );


  const text =
    document.getElementById(
      textId
    );


  const button =
    document.getElementById(
      buttonId
    );


  const card =
    document.getElementById(
      cardId
    );


  const enabled =
    feature === "bingo"
      ? context.channel.bingoEnabled === true
      : context.channel.killEnabled === true;


  text.textContent =
    enabled
      ? accessLabel(
          access
        )
      : "사용 안 함";


  card.dataset.access =
    access;


  if (
    access === "none"
  ) {

    button.textContent =
      enabled
        ? "접근 권한 없음"
        : "사용 안 함";


    button.classList.add(
      "disabled"
    );


    button.setAttribute(
      "aria-disabled",
      "true"
    );


    return;
  }


  button.classList.remove(
    "disabled"
  );


  button.removeAttribute(
    "aria-disabled"
  );


  button.textContent =
    access === "read"
      ? "보기"
      : "들어가기";
}


/* =========================================================
   채널 승인 대기 화면
========================================================= */

function renderPendingChannel(
  context,
  profile,
  user
) {

  document
    .getElementById(
      "userEmail"
    )
    .textContent =
      user.email ||
      "";


  document
    .getElementById(
      "currentChannelName"
    )
    .textContent =
      context.channel.name ||
      "HNSITE";


  const roleBadge =
    document.getElementById(
      "roleBadge"
    );


  roleBadge.textContent =
    "승인 대기";


  roleBadge.dataset.role =
    "pending";


  loadingPanel.innerHTML = `
    <p class="eyebrow">
      CHANNEL APPROVAL
    </p>

    <h2>
      채널 가입 승인 대기중입니다.
    </h2>

    <p class="muted">
      ${
        profile.name ||
        user.displayName ||
        "사용자"
      }님의
      ${
        context.channel.name ||
        "채널"
      }
      가입 신청이 접수되었습니다.
      <br />
      채널 소유자 또는 관리자가 승인하면 이용할 수 있습니다.
    </p>

    <a
      class="secondary-link-button inline-button"
      href="./channels.html"
    >
      채널 선택으로 돌아가기
    </a>
  `;
}


/* =========================================================
   초기화
========================================================= */

onAuthStateChanged(
  auth,
  async (
    user
  ) => {

    if (!user) {

      location.replace(
        "./index.html"
      );


      return;
    }


    try {

      currentUser = user;

      currentProfile =
        await loadPlatformProfile(
          user
        );


      currentContext =
        await loadCurrentChannelContext(
          user,
          currentProfile
        );

      const profile = currentProfile;
      const context = currentContext;


      setTopbarContext({
        user,
        profile,
        context
      });


      await initDeveloperChannelTools(
        user,
        profile,
        context
      );

      initChannelOwnerTools(
        user,
        profile,
        context
      );

      stopChannelAccessWatcher?.();
      stopChannelAccessWatcher = watchCurrentChannelAccess(
        user,
        profile,
        context,
        { allowPending: true }
      );


      /*
       * 일반 사용자의 pending 상태
       */
      if (
        !isDeveloper(
          profile
        ) &&
        isMemberPending(
          context.member
        )
      ) {

        renderPendingChannel(
          context,
          profile,
          user
        );


        return;
      }


      document
        .getElementById(
          "userEmail"
        )
        .textContent =
          user.email ||
          "";


      document
        .getElementById(
          "currentChannelName"
        )
        .textContent =
          context.channel.name ||
          "HNSITE";


      const roleBadge =
        document.getElementById(
          "roleBadge"
        );


      roleBadge.textContent =
        displayRole(
          context
        );


      roleBadge.dataset.role =
        isDeveloper(
          profile
        )

          ? "developer"

          : context.member.role;


      document
        .getElementById(
          "welcomeText"
        )
        .textContent =
          `${
            profile.name ||
            user.displayName ||
            "사용자"
          }님, ${
            context.channel.name ||
            "채널"
          }에 접속했습니다.`;


      /*
       * 채널 현황
       */
      initAdminDashboard(
        profile,
        context
      );


      /*
       * owner/admin/developer
       * 채널 가입 승인
       */
      initChannelMemberApproval(
        context
      );


      applyServiceAccess(
        context,
        "bingo",
        "bingoAccess",
        "bingoButton",
        "bingoCard"
      );


      applyServiceAccess(
        context,
        "kill",
        "killAccess",
        "killButton",
        "killCard"
      );


      // 쓸 수 있는 기능이 하나도 없을 때만 안내 카드를 보여 준다.
      const usable = ["bingo", "kill"].some((feature) => resolvedFeatureAccess(context, feature) !== "none");
      document.getElementById("serviceGrid").classList.toggle("hidden", usable);
      initHomeDashboard({ user, profile, context });


      loadingPanel
        .classList
        .add("hidden");


      appContent
        .classList
        .remove("hidden");

    } catch (error) {

      console.error(
        error
      );


      if (
        [
          "NO_CHANNEL",
          "CHANNEL_NOT_FOUND",
          "CHANNEL_INACTIVE"
        ].includes(
          error.code
        )
      ) {

        location.replace(
          "./channels.html"
        );


        return;
      }


      loadingPanel.innerHTML = `
        <h2>
          접근할 수 없습니다.
        </h2>

        <p>
          ${firebaseErrorMessage(
            error,
            error.message ||
            "접근할 수 없습니다."
          )}
        </p>

        <button
          id="retryLoad"
          type="button"
        >
          다시 시도
        </button>

        <button
          id="backLogin"
          class="secondary"
          type="button"
        >
          다른 계정으로 로그인
        </button>
      `;

      // 잠깐의 오류로 로그아웃되지 않게, 먼저 다시 시도하게 한다.
      document
        .getElementById(
          "retryLoad"
        )
        .addEventListener(
          "click",
          () => location.reload()
        );


      document
        .getElementById(
          "backLogin"
        )
        .addEventListener(
          "click",
          async () => {

            stopChannelAccessWatcher?.();

            await signOut(
              auth
            );


            location.replace(
              "./index.html"
            );
          }
        );
    }
  }
);


window.addEventListener("hnsite:channel-updated", (event) => {
  if (!currentContext || !event.detail?.channel) return;

  currentContext.channel = {
    ...currentContext.channel,
    ...event.detail.channel
  };

  const channelName = currentContext.channel.name || "HNSITE";
  const legacyChannelName = document.getElementById("currentChannelName");
  if (legacyChannelName) legacyChannelName.textContent = channelName;

  if (currentProfile && currentUser) {
    const welcomeText = document.getElementById("welcomeText");
    if (welcomeText) {
      welcomeText.textContent = `${currentProfile.name || currentUser.displayName || "사용자"}님, ${channelName}에 접속했습니다.`;
    }
  }

  applyServiceAccess(currentContext, "bingo", "bingoAccess", "bingoButton", "bingoCard");
  applyServiceAccess(currentContext, "kill", "killAccess", "killButton", "killCard");
});

window.addEventListener("hnsite:membership-updated", (event) => {
  if (!currentContext || !event.detail?.member) return;

  currentContext.member = {
    ...currentContext.member,
    ...event.detail.member
  };

  applyServiceAccess(currentContext, "bingo", "bingoAccess", "bingoButton", "bingoCard");
  applyServiceAccess(currentContext, "kill", "killAccess", "killButton", "killCard");
});

/* =========================================================
   로그아웃
========================================================= */

document
  .getElementById(
    "logoutButton"
  )
  .addEventListener(
    "click",
    async () => {

      stopChannelAccessWatcher?.();
      stopHomeDashboard();

      await signOut(
        auth
      );


      location.replace(
        "./index.html"
      );
    }
  );

