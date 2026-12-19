// 플랫폼 관리(admin.html)가 쓰는 데이터 작업 모음: 채널 만들기·저장, 신청 처리, 개발자 등록, 대기 중인 신청 수.
// 화면 그리기는 admin.js가 맡고, Firestore에 쓰고 읽는 일은 여기서만 한다.

import { db } from "./firebase-config.js";
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getCountFromServer,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { isDeveloper } from "./channel-context.js";
import { firebaseErrorMessage } from "./error-messages.js";
import { REQUEST_COLLECTION, STATUS_LIST } from "./plan.js";
import {
  channelNameRegistryRef,
  findOwnedChannel,
  isChannelNameAvailable,
  uniqueNameKey,
  validateChannelName
} from "./name-registry.js";

const MEMBER_BATCH_SIZE = 400;
const CREATION_COLLECTION = "channelCreationRequests";

/* ---------- 오류 글 ---------- */

export function adminError(error, fallback) {
  switch (error?.message) {
    case "CHANNEL_NAME_TAKEN": return "이미 사용 중인 채널 이름입니다.";
    case "OWNER_HAS_CHANNEL": return "이미 채널을 소유한 사용자입니다.";
    case "CHANNEL_NOT_FOUND": return "채널을 찾을 수 없습니다.";
    default: return firebaseErrorMessage(error, fallback);
  }
}

/* ---------- 대기 중인 신청 수 (왼쪽 메뉴의 숫자) ---------- */

const pending = { creation: 0, plan: 0 };

export function setPending(next) {
  Object.assign(pending, next);
  window.hnsiteAdminPending = { ...pending };
  window.dispatchEvent(new CustomEvent("hnsite:admin-pending", { detail: { ...pending } }));
}

const asked = (item) => item.createdAt?.toMillis?.() || 0;

// 채널 생성 신청(대기 중인 것만). 최근 신청이 먼저.
export function watchCreationRequests(onData, onError) {
  return onSnapshot(
    query(collection(db, CREATION_COLLECTION), where("status", "==", "pending")),
    (snapshot) => {
      const list = snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => asked(b) - asked(a));
      setPending({ creation: list.length });
      onData?.(list);
    },
    (error) => { console.error("채널 생성 신청 실시간 조회 실패", error); onError?.(error); }
  );
}

// 채널에서 들어온 유료 신청. 문서 id가 채널 id다.
export function watchPlanRequests(onData, onError) {
  return onSnapshot(
    collection(db, REQUEST_COLLECTION),
    (snapshot) => {
      const list = snapshot.docs.map((item) => ({ id: item.id, ...item.data() })).sort((a, b) => asked(b) - asked(a));
      setPending({ plan: list.length });
      onData?.(list);
    },
    (error) => { console.error("유료 신청 실시간 조회 실패", error); onError?.(error); }
  );
}

/* ---------- 읽기 ---------- */

export async function loadChannels() {
  const snapshot = await getDocs(collection(db, "channels"));
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

export async function loadUsers() {
  const snapshot = await getDocs(collection(db, "users"));
  return snapshot.docs.map((item) => ({ uid: item.id, ...item.data() }));
}

/* ---------- 채널 현황 (표와 상세에 쓰는 숫자) ---------- */
// 읽기 규칙이 막은 곳이나 실패한 곳은 undefined로 두고 화면에는 "—"로 보인다. 문서는 내려받지 않고 개수만 센다.

const MEMBER_OK = ["approved", "active"];
const toMs = (value) => (typeof value === "number" ? value : value?.toMillis?.() || 0);

async function attempt(job) {
  try { return await job(); } catch (error) { console.warn("채널 현황을 읽지 못했습니다", error); return undefined; }
}

async function countOf(ref, ...filters) {
  const result = await getCountFromServer(query(ref, ...filters));
  return result.data().count;
}

async function newestOf(ref, field) {
  const snapshot = await getDocs(query(ref, orderBy(field, "desc"), limit(1)));
  return snapshot.docs[0]?.data() || null;
}

// 표에 쓰는 값: 승인된 멤버 수, 마지막 활동(가장 최근 빙고방·킬내기 회차의 시각, ms). 활동이 한 번도 없으면 0, 알 수 없으면 null.
export async function loadChannelStat(channel) {
  const base = ["channels", channel.id];
  const kill = channel.killEnabled === true;
  const [members, room, match] = await Promise.all([
    attempt(() => countOf(collection(db, ...base, "members"), where("status", "in", MEMBER_OK))),
    attempt(() => newestOf(collection(db, ...base, "bingoRooms"), "updatedAt")),
    kill ? attempt(() => newestOf(collection(db, ...base, "killMatches"), "createdAt")) : null
  ]);
  const answers = kill ? [room, match] : [room];
  const known = answers.some((answer) => answer !== undefined);
  const roomAt = room ? Math.max(toMs(room.updatedAt), toMs(room.createdAt)) : 0;
  const matchAt = match ? Math.max(toMs(match.createdAt), toMs(match.endedAt)) : 0;
  return { members: members ?? null, activity: known ? Math.max(roomAt, matchAt) : null };
}

// 상세 패널에 쓰는 값: 승인 대기 멤버, 진행 중인 빙고방·킬내기 수.
export async function loadChannelDetail(channel) {
  const base = ["channels", channel.id];
  const [members, pending, bingo, kill] = await Promise.all([
    attempt(() => countOf(collection(db, ...base, "members"), where("status", "in", MEMBER_OK))),
    attempt(() => countOf(collection(db, ...base, "members"), where("status", "==", "pending"))),
    attempt(() => countOf(collection(db, ...base, "bingoRooms"), where("status", "==", "active"))),
    channel.killEnabled === true ? attempt(() => countOf(collection(db, ...base, "killMatches"), where("status", "==", "active"))) : null
  ]);
  return { members: members ?? null, pending: pending ?? null, bingo: bingo ?? null, kill: kill ?? null };
}

// 모든 채널의 표 값을 몇 개씩 나눠 읽는다. 하나가 끝날 때마다 onEach(channelId, stat).
export async function loadChannelStats(channels, onEach, width = 4) {
  const queue = [...channels];
  const worker = async () => {
    while (queue.length) {
      const channel = queue.shift();
      onEach(channel.id, await loadChannelStat(channel));
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, queue.length) }, worker));
}

// 채널 소유자가 될 수 있는 사람: 가입한 일반 사용자 (개발자는 뺀다)
export function ownerCandidates(users) {
  return users
    .filter((user) => !isDeveloper(user))
    .sort((a, b) => String(a.name || a.email || "").localeCompare(String(b.name || b.email || ""), "ko"));
}

/* ---------- 채널 만들기 ---------- */

// 새 채널은 무료로 시작한다. 신청에서 만들 때(requestUid)는 신청도 같이 승인으로 바꾼다.
export async function createChannel({ name, owner, bingoEnabled, killEnabled, requestUid = "", actorUid }) {
  const checked = validateChannelName(name);
  if (!checked.ok) throw new Error(checked.message);
  if (await findOwnedChannel(owner.uid)) throw new Error("OWNER_HAS_CHANNEL");

  const availability = await isChannelNameAvailable(checked.name);
  if (!availability.available) throw new Error("CHANNEL_NAME_TAKEN");
  const nameKey = availability.key;

  const channelRef = doc(collection(db, "channels"));
  const memberRef = doc(db, "channels", channelRef.id, "members", owner.uid);
  const mirrorRef = doc(db, "users", owner.uid, "memberships", channelRef.id);
  const directoryRef = doc(db, "channelDirectory", channelRef.id);
  const nameRef = channelNameRegistryRef(nameKey);
  const requestRef = requestUid ? doc(db, CREATION_COLLECTION, requestUid) : null;

  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(nameRef)).exists()) throw new Error("CHANNEL_NAME_TAKEN");

    transaction.set(nameRef, { channelId: channelRef.id, name: checked.name, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    transaction.set(channelRef, {
      name: checked.name,
      nameKey,
      photoURL: "",
      ownerUid: owner.uid,
      createdBy: actorUid,
      status: "active",
      subscriptionStatus: "free",
      bingoEnabled,
      killEnabled,
      killPlan: "none",
      maxActiveBingoRoomsPerManager: 5,
      subscriptionStartedAt: null,
      subscriptionEndsAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.set(memberRef, {
      uid: owner.uid,
      name: owner.name || owner.email || "소유자",
      email: owner.email || "",
      role: "owner",
      status: "approved",
      bingoAccess: bingoEnabled ? "write" : "none",
      killSheetAccess: killEnabled ? "write" : "none",
      requestedAt: null,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.set(mirrorRef, {
      channelId: channelRef.id,
      channelName: checked.name,
      role: "owner",
      status: "approved",
      requestedAt: null,
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.set(directoryRef, {
      name: checked.name,
      nameKey,
      photoURL: "",
      ownerName: "",
      status: "active",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    if (requestRef && requestUid === owner.uid) {
      transaction.update(requestRef, {
        status: "approved",
        channelId: channelRef.id,
        approvedAt: serverTimestamp(),
        approvedByUid: actorUid,
        rejectedAt: null,
        rejectedByUid: "",
        updatedAt: serverTimestamp()
      });
    }
  });

  return {
    id: channelRef.id,
    name: checked.name,
    nameKey,
    photoURL: "",
    ownerUid: owner.uid,
    status: "active",
    subscriptionStatus: "free",
    bingoEnabled,
    killEnabled,
    subscriptionStartedAt: null,
    subscriptionEndsAt: null,
    createdAt: Timestamp.now()
  };
}

/* ---------- 채널 저장 (이름·상태·기능·등급·만료일을 한 번에) ---------- */

async function updateMemberAccesses(channelId, channelStatus, bingoEnabled, killEnabled) {
  const snapshot = await getDocs(collection(db, "channels", channelId, "members"));
  const editable = snapshot.docs.filter((item) => ["approved", "active", "suspended"].includes(item.data().status));

  for (let start = 0; start < editable.length; start += MEMBER_BATCH_SIZE) {
    const batch = writeBatch(db);
    editable.slice(start, start + MEMBER_BATCH_SIZE).forEach((item) => {
      const usable = channelStatus === "active" && ["approved", "active"].includes(item.data().status);
      batch.update(item.ref, {
        bingoAccess: usable && bingoEnabled ? "write" : "none",
        killSheetAccess: usable && killEnabled ? "write" : "none",
        updatedAt: serverTimestamp()
      });
    });
    await batch.commit();
  }
}

const paidNow = (id) => id === "lite" || id === "trial" || id === "active";

// input: { name, status("active"|"suspended"), grade, endsAt(Timestamp|null), bingoEnabled, killEnabled }
// 돌려주는 값: 화면에 들고 있는 채널 정보에 덮어쓸 값
export async function saveChannel(channel, input) {
  const checked = validateChannelName(input.name);
  if (!checked.ok) throw new Error(checked.message);

  const name = checked.name;
  const status = input.status;
  const bingoEnabled = status === "active" && input.bingoEnabled;
  const killEnabled = status === "active" && input.killEnabled;
  const rawGrade = STATUS_LIST.includes(channel.subscriptionStatus) ? channel.subscriptionStatus : "beta";

  const oldKey = channel.nameKey || uniqueNameKey(channel.name || "");
  let nameKey = uniqueNameKey(name);
  if (nameKey !== oldKey) {
    const availability = await isChannelNameAvailable(name, channel.id);
    if (!availability.available) throw new Error("CHANNEL_NAME_TAKEN");
    nameKey = availability.key;
  }

  const patch = {
    name,
    nameKey,
    status,
    subscriptionStatus: input.grade,
    bingoEnabled,
    killEnabled,
    subscriptionEndsAt: input.endsAt ?? null
  };
  const channelPatch = { ...patch, updatedAt: serverTimestamp() };
  const local = { ...patch };
  if (input.grade === "free") {
    channelPatch.subscriptionStartedAt = null;
    local.subscriptionStartedAt = null;
  } else if (paidNow(input.grade) && !paidNow(rawGrade)) {
    const now = Timestamp.now();
    channelPatch.subscriptionStartedAt = now;
    local.subscriptionStartedAt = now;
  }

  const channelRef = doc(db, "channels", channel.id);
  const directoryRef = doc(db, "channelDirectory", channel.id);
  const newNameRef = channelNameRegistryRef(nameKey);
  const oldNameRef = oldKey ? channelNameRegistryRef(oldKey) : null;
  const renamed = Boolean(oldNameRef) && oldNameRef.path !== newNameRef.path;

  await runTransaction(db, async (transaction) => {
    const channelSnapshot = await transaction.get(channelRef);
    const directorySnapshot = await transaction.get(directoryRef);
    const newNameSnapshot = await transaction.get(newNameRef);
    const oldNameSnapshot = renamed ? await transaction.get(oldNameRef) : null;

    if (!channelSnapshot.exists()) throw new Error("CHANNEL_NOT_FOUND");
    if (newNameSnapshot.exists() && newNameSnapshot.data().channelId !== channel.id) throw new Error("CHANNEL_NAME_TAKEN");

    transaction.set(newNameRef, {
      channelId: channel.id,
      name,
      createdAt: newNameSnapshot.exists() ? newNameSnapshot.data().createdAt || serverTimestamp() : serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    transaction.update(channelRef, channelPatch);

    // 검색 목록은 로그인한 누구나 읽으므로 이름·이메일을 담지 않는다.
    const directoryBody = { name, nameKey, photoURL: channel.photoURL || "", ownerName: "", status, updatedAt: serverTimestamp() };
    if (directorySnapshot.exists()) transaction.update(directoryRef, directoryBody);
    else transaction.set(directoryRef, { ...directoryBody, createdAt: channel.createdAt || serverTimestamp() });

    if (renamed && oldNameSnapshot?.exists() && oldNameSnapshot.data().channelId === channel.id) transaction.delete(oldNameRef);
  });

  // 채널 목록 화면이 열려 있으면 새로고침 없이 맞춰지도록 알린다.
  window.dispatchEvent(new CustomEvent("hnsite:channel-saved", { detail: { channelId: channel.id } }));

  // 멤버 권한은 상태나 기능이 바뀐 때만 다시 쓴다.
  const accessChanged = status !== (channel.status || "active")
    || bingoEnabled !== (channel.bingoEnabled === true)
    || killEnabled !== (channel.killEnabled === true);
  if (accessChanged) await updateMemberAccesses(channel.id, status, bingoEnabled, killEnabled);

  return local;
}

/* ---------- 신청 처리 ---------- */

export async function rejectCreationRequest(request, actorUid) {
  await updateDoc(doc(db, CREATION_COLLECTION, request.id), {
    status: "rejected",
    rejectedAt: serverTimestamp(),
    rejectedByUid: actorUid,
    approvedAt: null,
    approvedByUid: "",
    channelId: "",
    updatedAt: serverTimestamp()
  });
}

// 유료 신청은 처리하면(승인이든 거절이든) 문서를 지운다.
export function deletePlanRequest(channelId) {
  return deleteDoc(doc(db, REQUEST_COLLECTION, channelId));
}

/* ---------- 플랫폼 역할 (개발자 · 플랫폼 관리자) ---------- */

export const KIND_LABEL = { developer: "개발자", admin: "플랫폼 관리자" };
export const CAN_LABEL = { create: "채널 생성", edit: "채널 수정", requests: "신청 처리" };

// 둘 다 platformRole·role이 developer이고, platformTitle로 나눈다. (없으면 개발자)
export const isDeveloperRecord = (person) => person?.platformRole === "developer" || person?.role === "developer";

export function platformKind(person) {
  if (!isDeveloperRecord(person)) return "user";
  return person.platformTitle === "admin" ? "admin" : "developer";
}

// users 문서의 platformRole·role·platformTitle 세 칸을 같이 바꾼다. (보안 규칙이 platformRole·role 중 하나만 developer여도 플랫폼 권한으로 본다)
// 역할이 바뀌면 기능 선택(platformCan)은 지워서 기본(전부 켜짐)으로 돌린다.
// kind: "developer" | "admin" | "user"
export async function setPlatformKind(uid, kind) {
  const role = kind === "user" ? "user" : "developer";
  await updateDoc(doc(db, "users", uid), { platformRole: role, role, platformTitle: kind, platformCan: deleteField(), updatedAt: serverTimestamp() });
}

// 플랫폼 관리자가 쓸 수 있는 기능을 저장한다. keys는 CAN_LABEL의 키 중 켜 둔 것.
export async function setPlatformCan(uid, keys) {
  await updateDoc(doc(db, "users", uid), { platformCan: keys, updatedAt: serverTimestamp() });
}