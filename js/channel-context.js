import {
  db
} from "./firebase-config.js";

import {
  doc,
  getDoc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";




export function platformRole(
  profile
) {
  return (
    profile?.platformRole ||
    (
      profile?.role ===
      "developer"
        ? "developer"
        : "user"
    )
  );
}


export function isDeveloper(
  profile
) {
  return (
    platformRole(
      profile
    ) === "developer"
  );
}


/*
 * 플랫폼 역할은 둘이다. 둘 다 platformRole이 developer이고, platformTitle로 나눈다.
 *   개발자        : platformTitle이 없거나 developer (최고관리자. 역할을 지정·해제한다)
 *   플랫폼 관리자 : platformTitle이 admin           (플랫폼 관리를 쓰지만 역할은 못 바꾼다)
 */
export const PLATFORM_TITLE_ADMIN = "admin";


export function isPlatformAdmin(
  profile
) {
  return (
    isDeveloper(
      profile
    ) &&
    profile?.platformTitle ===
      PLATFORM_TITLE_ADMIN
  );
}


// 역할을 지정·해제할 수 있는 사람: 개발자 중 플랫폼 관리자가 아닌 사람
export function isTopDeveloper(
  profile
) {
  return (
    isDeveloper(
      profile
    ) &&
    !isPlatformAdmin(
      profile
    )
  );
}


export function platformRoleLabel(
  profile
) {
  return (
    isPlatformAdmin(
      profile
    )
      ? "플랫폼 관리자"
      : "개발자"
  );
}


/*
 * 플랫폼 관리자가 쓸 수 있는 기능. 개발자가 사람마다 켜고 끈다. (platformCan 배열)
 *   create   : 채널 생성
 *   edit     : 채널 수정 (저장·사용자 관리·유료 승인)
 *   requests : 신청 처리 (승인·거절·신청에서 채널 만들기)
 * platformCan이 없으면 전부 켜진 것으로 본다. 개발자는 항상 전부 쓴다.
 * 화면에서만 막는 값이다. (요금제 한도와 같다)
 */
export const PLATFORM_CAN_KEYS = [
  "create",
  "edit",
  "requests"
];


export function platformCanList(
  profile
) {
  const list =
    profile?.platformCan;

  return (
    Array.isArray(list)
      ? PLATFORM_CAN_KEYS.filter(
          (key) =>
            list.includes(key)
        )
      : [...PLATFORM_CAN_KEYS]
  );
}


export function platformCan(
  profile,
  key
) {
  if (
    !isDeveloper(
      profile
    )
  ) {
    return false;
  }

  if (
    !isPlatformAdmin(
      profile
    )
  ) {
    return true;
  }

  return platformCanList(
    profile
  ).includes(
    key
  );
}


export function normalizeMemberStatus(
  status
) {

  if (
    status === "active"
  ) {
    return "approved";
  }


  return (
    status ||
    "pending"
  );
}


export function isMemberApproved(
  member
) {
  return (
    normalizeMemberStatus(
      member?.status
    ) === "approved"
  );
}


export function isMemberPending(
  member
) {
  return (
    normalizeMemberStatus(
      member?.status
    ) === "pending"
  );
}


export function channelRoleLabel(
  role
) {
  return (
    {
      owner:
        "소유자",

      admin:
        "관리자",

      member:
        "멤버",

      developer:
        "개발자"
    }[role] ||
    role ||
    "멤버"
  );
}


export function accessLabel(
  value
) {
  return (
    {
      none:
        "접근 권한 없음",

      read:
        "보기",

      write:
        "사용 가능"
    }[value] ||
    "접근 권한 없음"
  );
}


export function currentChannelStorageKey(
  uid
) {
  return (
    `hnsiteCurrentChannelId:${uid}`
  );
}


export function setCurrentChannelId(
  uid,
  channelId
) {
  localStorage.setItem(
    currentChannelStorageKey(
      uid
    ),
    channelId
  );

  rememberChannelVisit(
    uid,
    channelId
  );
}


/*
 * 채널 목록을 "최근 들어간 순"으로 보여 주려고
 * 이 브라우저에서 채널에 들어간 시각을 적어 둔다.
 */
export function channelVisitsStorageKey(
  uid
) {
  return (
    `hnsiteChannelVisits:${uid}`
  );
}


export function channelVisits(
  uid
) {
  try {
    const saved =
      JSON.parse(
        localStorage.getItem(
          channelVisitsStorageKey(
            uid
          )
        ) || "{}"
      );

    return (
      saved &&
      typeof saved === "object" &&
      !Array.isArray(saved)
    )
      ? saved
      : {};
  } catch {
    return {};
  }
}


function rememberChannelVisit(
  uid,
  channelId
) {
  try {
    const visits =
      channelVisits(
        uid
      );

    visits[channelId] =
      Date.now();

    const kept =
      Object.entries(
        visits
      )
        .sort(
          (a, b) =>
            b[1] - a[1]
        )
        .slice(
          0,
          60
        );

    localStorage.setItem(
      channelVisitsStorageKey(
        uid
      ),
      JSON.stringify(
        Object.fromEntries(
          kept
        )
      )
    );
  } catch {
    /* 저장할 수 없으면 기록만 건너뛴다. */
  }
}


export function clearCurrentChannelId(
  uid
) {
  localStorage.removeItem(
    currentChannelStorageKey(
      uid
    )
  );
}


export function currentRoomStorageKey(
  channelId
) {
  return (
    `hnsiteCurrentRoomId:${channelId}`
  );
}


export function archiveRoomStorageKey(
  channelId
) {
  return (
    `hnsiteArchiveRoomId:${channelId}`
  );
}


/* =========================================================
   플랫폼 사용자
========================================================= */

export async function loadPlatformProfile(
  user
) {

  const snapshot =
    await getDoc(
      doc(
        db,
        "users",
        user.uid
      )
    );


  if (
    !snapshot.exists()
  ) {

    throw new Error(
      "등록되지 않은 계정입니다."
    );
  }


  const profile =
    snapshot.data();


  /*
   * 플랫폼 승인 여부로 로그인 차단하지 않는다.
   *
   * Google 로그인 성공 후 users/{uid}가 존재하면
   * 채널 선택 화면 사용 가능.
   */
  const platformProfile = {
    uid:
      user.uid,

    ...profile,

    platformRole:
      platformRole(
        profile
      )
  };


  keepProfileNameCurrent(
    platformProfile
  );

  return platformProfile;
}


/*
 * 보안 규칙은 기록에 남는 이름이 users/{uid}.name과 같은지 검사한다.
 * 다른 탭이나 기기에서 사용자명을 바꿔도 따라가도록 이름만 갱신한다.
 */
function keepProfileNameCurrent(
  profile
) {
  onSnapshot(
    doc(
      db,
      "users",
      profile.uid
    ),

    (snapshot) => {
      const name =
        snapshot.data()?.name;

      if (name) {
        profile.name = name;
      }
    },

    (error) => console.warn(
      "사용자명 갱신 감시 실패",
      error
    )
  );
}


/* =========================================================
   현재 채널
========================================================= */

export async function loadCurrentChannelContext(
  user,
  profile = null
) {

  const resolvedProfile =
    profile ||
    await loadPlatformProfile(
      user
    );


  const channelId =
    localStorage.getItem(
      currentChannelStorageKey(
        user.uid
      )
    );


  if (!channelId) {

    const error =
      new Error(
        "사용할 채널을 먼저 선택해주세요."
      );


    error.code =
      "NO_CHANNEL";


    throw error;
  }


  const channelSnapshot =
    await getDoc(
      doc(
        db,
        "channels",
        channelId
      )
    );


  if (
    !channelSnapshot.exists()
  ) {

    clearCurrentChannelId(
      user.uid
    );


    const error =
      new Error(
        "선택한 채널을 찾을 수 없습니다."
      );


    error.code =
      "CHANNEL_NOT_FOUND";


    throw error;
  }


  const channel = {
    id:
      channelSnapshot.id,

    ...channelSnapshot.data()
  };


  if (
    channel.status !==
    "active"
  ) {

    const error =
      new Error(
        "현재 사용할 수 없는 채널입니다."
      );


    error.code =
      "CHANNEL_INACTIVE";


    throw error;
  }


  /*
   * 개발자는 실제 member 문서가 없어도
   * 모든 채널 접근 가능.
   */
  if (
    isDeveloper(
      resolvedProfile
    )
  ) {

    return {
      profile:
        resolvedProfile,

      channelId,

      channel,

      member: {
        uid:
          user.uid,

        role:
          "developer",

        status:
          "approved",

        bingoAccess:
          "write",

        killSheetAccess:
          "write",

        virtualDeveloper:
          true
      }
    };
  }


  const memberSnapshot =
    await getDoc(
      doc(
        db,
        "channels",
        channelId,
        "members",
        user.uid
      )
    );


  if (
    !memberSnapshot.exists()
  ) {

    clearCurrentChannelId(
      user.uid
    );


    const error =
      new Error(
        "선택한 채널에 가입되어 있지 않습니다."
      );


    error.code =
      "CHANNEL_NOT_FOUND";


    throw error;
  }


  const member = {
    uid:
      memberSnapshot.id,

    ...memberSnapshot.data(),

    status:
      normalizeMemberStatus(
        memberSnapshot.data()
          .status
      )
  };


  /*
   * pending도 app.html까지는 들어가서
   * 승인 대기 화면을 보여준다.
   */
  if (
    ![
      "approved",
      "pending"
    ].includes(
      member.status
    )
  ) {

    const error =
      new Error(
        "현재 사용할 수 없는 채널입니다."
      );


    error.code =
      "CHANNEL_INACTIVE";


    throw error;
  }


  return {
    profile:
      resolvedProfile,

    channelId,

    channel,

    member
  };
}


/* =========================================================
   채널 관리자
========================================================= */

export function isChannelManager(
  context
) {

  if (
    isDeveloper(
      context?.profile
    )
  ) {
    return true;
  }


  if (
    !isMemberApproved(
      context?.member
    )
  ) {
    return false;
  }


  return (
    [
      "owner",
      "admin"
    ].includes(
      context.member.role
    )
  );
}


/* =========================================================
   구독 상태
========================================================= */

export function isSubscriptionExpired(
  channel
) {

  if (!channel) {
    return true;
  }


  if (
    channel.subscriptionStatus ===
    "expired"
  ) {
    return true;
  }


  const endsAt =
    channel.subscriptionEndsAt
      ?.toMillis?.();


  return (
    Number.isFinite(
      endsAt
    ) &&
    endsAt <=
      Date.now()
  );
}


/* =========================================================
   기능 권한
========================================================= */
export function resolvedFeatureAccess(
  context,
  feature
) {
  if (
    !context?.channel ||
    !context?.member
  ) {
    return "none";
  }

  const enabled =
    feature === "bingo"
      ? context.channel.bingoEnabled === true
      : context.channel.killEnabled === true;

  if (!enabled) {
    return "none";
  }

  /*
   * developer는 활성화된 기능에 대해
   * 항상 write 권한.
   */
  if (
    isDeveloper(
      context.profile
    )
  ) {
    return "write";
  }

  if (
    isMemberPending(
      context.member
    )
  ) {
    return "none";
  }

  const expired =
    isSubscriptionExpired(
      context.channel
    );

  if (
    isChannelManager(
      context
    )
  ) {
    return expired
      ? "read"
      : "write";
  }

  const field =
    feature === "bingo"
      ? "bingoAccess"
      : "killSheetAccess";

  const memberAccess =
    ["read", "write"].includes(
      context.member[field]
    )
      ? context.member[field]
      : "none";

  return (
    expired &&
    memberAccess === "write"
  )
    ? "read"
    : memberAccess;
}

/* =========================================================
   화면 역할
========================================================= */

export function displayRole(
  context
) {

  if (
    isDeveloper(
      context?.profile
    )
  ) {
    return platformRoleLabel(
      context.profile
    );
  }


  return channelRoleLabel(
    context?.member?.role
  );
}

/* =========================================================
   현재 채널 접근 상태 실시간 감시
========================================================= */
export function watchCurrentChannelAccess(
  user,
  profile,
  context,
  {
    feature = null,
    allowPending = false
  } = {}
) {
  if (!user || !context?.channelId) return () => {};

  let finished = false;
  const unsubscribers = [];

  const leaveChannel = () => {
    if (finished) return;
    finished = true;
    clearCurrentChannelId(user.uid);
    location.replace("./channels.html");
  };

  const leaveFeature = () => {
    if (finished) return;
    finished = true;
    location.replace("./app.html");
  };

  unsubscribers.push(
    onSnapshot(
      doc(db, "channels", context.channelId),
      (snapshot) => {
        if (!snapshot.exists() || snapshot.data().status !== "active") {
          leaveChannel();
          return;
        }

        const channel = {
          id: snapshot.id,
          ...snapshot.data()
        };

        context.channel = channel;

        const legacyChannelName = document.getElementById("currentChannelName");
        if (legacyChannelName) {
          legacyChannelName.textContent = channel.name || "HNSITE";
        }

        window.dispatchEvent(new CustomEvent("hnsite:channel-updated", {
          detail: { channel: { ...channel } }
        }));

        if (feature === "bingo" && channel.bingoEnabled !== true) leaveFeature();
        if (feature === "kill" && channel.killEnabled !== true) leaveFeature();
      },
      (error) => console.error("채널 상태 실시간 확인 실패", error)
    )
  );

  if (!isDeveloper(profile)) {
    unsubscribers.push(
      onSnapshot(
        doc(db, "channels", context.channelId, "members", user.uid),
        (snapshot) => {
          if (!snapshot.exists()) {
            leaveChannel();
            return;
          }

          const member = {
            uid: snapshot.id,
            ...snapshot.data(),
            status: normalizeMemberStatus(snapshot.data().status)
          };

          context.member = member;

          window.dispatchEvent(new CustomEvent("hnsite:membership-updated", {
            detail: { member: { ...member } }
          }));

          const status = member.status;
          if (status === "pending" && allowPending) return;
          if (status !== "approved") {
            leaveChannel();
            return;
          }

          if (feature && resolvedFeatureAccess(context, feature) === "none") {
            leaveFeature();
          }
        },
        (error) => console.error("채널 멤버십 실시간 확인 실패", error)
      )
    );
  }

  return () => {
    finished = true;
    unsubscribers.forEach((unsubscribe) => unsubscribe?.());
  };
}
