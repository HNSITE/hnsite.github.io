import { auth, db } from "./firebase-config.js";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import {
  doc,
  getDoc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import {
  loadCurrentChannelContext,
  loadPlatformProfile
} from "./channel-context.js";
import {
  uniqueNameKey,
  userNameRegistryRef,
  validateUserName
} from "./name-registry.js";

const googleLoginButton = document.getElementById("googleLoginButton");
const loginMessage = document.getElementById("loginMessage");
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: "select_account" });

// 로그인은 Firebase 기본 설정만으로 브라우저를 껐다 켜도 유지된다.
// 여기서 저장 위치를 바꾸면, 열어 둔 다른 탭이 로그아웃된 줄 알고 로그인 화면으로 튕긴다.
let busy = false;

function setMessage(text, success = false) {
  loginMessage.textContent = text || "";
  loginMessage.classList.toggle("success", success);
}

function setBusy(value, text = "Google 계정 확인 중...") {
  busy = value;
  googleLoginButton.disabled = value;
  const label = googleLoginButton.querySelector("span:last-child");
  if (label) label.textContent = value ? text : "Google 계정으로 로그인";
}

// 고른 이름 후보를 앞에서부터 잡는다. 하나라도 잡으면 true.
async function claimUserName(user, candidates) {
  const userRef = doc(db, "users", user.uid);

  for (const rawCandidate of candidates) {
    const candidate = validateUserName(rawCandidate);
    if (!candidate.ok) continue;
    const registryRef = userNameRegistryRef(candidate.key);

    try {
      await runTransaction(db, async (transaction) => {
        const userSnapshot = await transaction.get(userRef);
        const registrySnapshot = await transaction.get(registryRef);

        if (userSnapshot.exists() && userSnapshot.data().nameKey) return;
        if (registrySnapshot.exists() && registrySnapshot.data().uid !== user.uid) {
          throw new Error("NAME_TAKEN");
        }

        transaction.set(registryRef, {
          uid: user.uid,
          name: candidate.name,
          createdAt: registrySnapshot.exists() ? registrySnapshot.data().createdAt || serverTimestamp() : serverTimestamp(),
          updatedAt: serverTimestamp()
        });

        if (userSnapshot.exists()) {
          transaction.update(userRef, {
            name: candidate.name,
            nameKey: candidate.key,
            updatedAt: serverTimestamp()
          });
        } else {
          transaction.set(userRef, {
            name: candidate.name,
            nameKey: candidate.key,
            email: user.email || "",
            platformRole: "user",
            role: "user",
            status: "approved",
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          });
        }
      });
      return true;
    } catch (error) {
      if (error.message === "NAME_TAKEN") continue;
      throw error;
    }
  }

  return false;
}

// 처음 들어온 사람은 게임 닉네임을 직접 정한다. 정해질 때까지 기다린다.
function askNickname(user, existingName) {
  const card = document.querySelector(".login-card");
  card.classList.add("join-card");
  card.innerHTML = `
    <div class="brand">HNSITE</div>
    <h1>게임에서 쓰는 닉네임을 알려주세요</h1>
    <p class="muted">순위표와 방송 화면에 이 이름이 보입니다. Google 이름은 보이지 않습니다.</p>
    <form id="joinForm" novalidate>
      <label for="joinName">닉네임</label>
      <input id="joinName" type="text" maxlength="20" autocomplete="nickname" placeholder="게임 닉네임">
      <small class="muted">2~20자 · 나중에 ‘내 정보’에서 바꿀 수 있어요</small>
      <p class="join-preview">이렇게 보여요 <b id="joinPreview">닉네임</b></p>
      <p id="joinMessage" class="message" role="alert"></p>
      <button id="joinSubmit" type="submit">이 이름으로 시작하기</button>
    </form>
    <button id="joinOther" class="secondary" type="button">다른 Google 계정으로 로그인</button>
  `;
  const input = card.querySelector("#joinName");
  const preview = card.querySelector("#joinPreview");
  const message = card.querySelector("#joinMessage");
  const submit = card.querySelector("#joinSubmit");
  input.value = validateUserName(existingName).ok ? existingName : "";
  const show = () => { preview.textContent = input.value.trim() || "닉네임"; };
  input.addEventListener("input", show);
  show();
  input.focus();
  card.querySelector("#joinOther").addEventListener("click", async () => {
    await signOut(auth);
    location.reload();
  });

  return new Promise((resolve) => {
    card.querySelector("#joinForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const checked = validateUserName(input.value);
      if (!checked.ok) { message.textContent = checked.message; return; }
      submit.disabled = true;
      message.textContent = "";
      try {
        if (await claimUserName(user, [checked.name])) return resolve();
        message.textContent = "이미 쓰고 있는 닉네임입니다. 다른 이름을 입력해 주세요.";
      } catch (error) {
        console.error("닉네임 저장 실패", error);
        message.textContent = "닉네임을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.";
      }
      submit.disabled = false;
    });
  });
}

async function ensureUserProfile(user) {
  const snapshot = await getDoc(doc(db, "users", user.uid));
  const profile = snapshot.exists() ? snapshot.data() : null;
  if (profile?.nameKey) return;
  await askNickname(user, profile?.name || "");
}

function incomingChannelName() {
  return new URLSearchParams(location.search).get("channel")?.trim() || "";
}

async function handleUser(user) {
  await ensureUserProfile(user);

  const sharedChannelName = incomingChannelName();
  if (sharedChannelName) {
    location.replace(`./channels.html?channel=${encodeURIComponent(sharedChannelName)}`);
    return;
  }

  const profile = await loadPlatformProfile(user);
  try {
    await loadCurrentChannelContext(user, profile);
    location.replace("./app.html");
  } catch (_) {
    location.replace("./channels.html");
  }
}

// 저장된 로그인을 확인하는 동안에는 버튼을 잠가 둔다. 확인이 끝나지 않으면 8초 뒤에 연다.
const unlock = setTimeout(() => { if (!busy) setBusy(false); }, 8000);

onAuthStateChanged(auth, async (user) => {
  clearTimeout(unlock);
  if (busy) return;
  if (!user) return setBusy(false);
  try {
    setBusy(true, "자동 로그인 중...");
    await handleUser(user);
  } catch (error) {
    console.error("로그인 사용자 초기화 실패", error);
    setMessage("계정 정보를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.");
    setBusy(false);
  }
});

googleLoginButton.addEventListener("click", async () => {
  if (busy) return;
  setBusy(true);
  setMessage("");

  try {
    const result = await signInWithPopup(auth, provider);
    await handleUser(result.user);
  } catch (error) {
    console.error("Google 로그인 실패", error);
    let text = "Google 로그인에 실패했습니다. 다시 시도해주세요.";
    if (error.code === "auth/popup-closed-by-user") text = "Google 로그인 창이 닫혔습니다.";
    else if (error.code === "auth/popup-blocked") text = "브라우저에서 팝업이 차단되었습니다. 팝업을 허용해주세요.";
    else if (error.code === "auth/unauthorized-domain") text = "현재 사이트 주소가 Firebase 승인 도메인에 등록되지 않았습니다.";
    else if (error.code === "permission-denied" || String(error.message || "").includes("Missing or insufficient permissions")) text = "Firestore 사용자 정보를 확인할 권한이 없습니다.";
    setMessage(text);
    setBusy(false);
  }
});
