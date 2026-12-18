// 개발자 관리: 프로그램 전체를 관리할 수 있는 "개발자"를 등록하고 해제한다. 개발자에게만 열린다.
// 사람마다 users 문서의 platformRole·role 두 칸을 같이 바꾼다. (보안 규칙이 둘 중 하나만 developer여도 개발자로 본다)

import { db } from "./firebase-config.js";
import { collection, doc, getDocs, serverTimestamp, updateDoc } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { firebaseErrorMessage } from "./error-messages.js";
import { showConfirm } from "./ui-dialog.js";

const SEARCH_LIMIT = 8;

let me = null;
let people = [];
let term = "";
let busy = false;
let loaded = false;
let modal = null;

const isDev = (person) => person?.platformRole === "developer" || person?.role === "developer";
const byName = (a, b) => String(a.name || a.email || "").localeCompare(String(b.name || b.email || ""), "ko");
const label = (person) => person.name || person.email || "이름 없음";

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key === "class") el.className = value;
    else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value);
    else if (key === "disabled") el.disabled = Boolean(value);
    else el.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

function say(text, ok = false) {
  const message = modal?.querySelector(".admin-modal-message");
  if (!message) return;
  message.textContent = text;
  message.classList.toggle("success", ok);
}

function row(person, ...actions) {
  return h("article", { class: "channel-request-item" },
    h("div", { class: "channel-request-info" },
      h("strong", {}, label(person)),
      person.name && person.email ? h("span", {}, person.email) : null),
    h("div", { class: "channel-request-actions" }, actions));
}

function draw() {
  const developers = people.filter(isDev).sort(byName);
  const query = term.toLocaleLowerCase("ko");
  const found = query
    ? people.filter((person) => !isDev(person) && `${person.name || ""} ${person.email || ""}`.toLocaleLowerCase("ko").includes(query)).sort(byName)
    : [];

  modal.querySelector("#devAdminCurrent").replaceChildren(
    h("h3", {}, "개발자", h("b", {}, developers.length)),
    ...developers.map((person) => person.uid === me?.uid
      ? row(person, h("span", { class: "dev-admin-me" }, "나"))
      : row(person, h("button", { type: "button", class: "danger-outline", disabled: busy, onclick: () => change(person, "user") }, "해제"))));

  const results = modal.querySelector("#devAdminResults");
  if (!query) results.replaceChildren();
  else if (!found.length) results.replaceChildren(h("div", { class: "channel-request-empty" }, "검색 결과가 없습니다."));
  else results.replaceChildren(...found.slice(0, SEARCH_LIMIT).map((person) =>
    row(person, h("button", { type: "button", class: "secondary", disabled: busy, onclick: () => change(person, "developer") }, "개발자로 등록"))));
}

async function change(person, next) {
  if (busy || person.uid === me?.uid) return;
  const promote = next === "developer";
  const ok = await showConfirm(
    promote ? `${label(person)}님을 개발자로 등록할까요?` : `${label(person)}님의 개발자 등록을 해제할까요?`,
    { title: promote ? "개발자 등록" : "개발자 해제", confirmText: promote ? "등록" : "해제", danger: !promote });
  if (!ok) return;

  busy = true;
  draw();
  try {
    await updateDoc(doc(db, "users", person.uid), { platformRole: next, role: next, updatedAt: serverTimestamp() });
    person.platformRole = next;
    person.role = next;
    say(promote ? "개발자로 등록했습니다." : "개발자 등록을 해제했습니다.", true);
  } catch (error) {
    console.error("개발자 등록 변경 실패", error);
    say(firebaseErrorMessage(error, "저장하지 못했습니다."));
  }
  busy = false;
  draw();
}

function close() {
  modal?.classList.add("hidden");
  document.body.classList.remove("modal-open");
  document.removeEventListener("keydown", onKey);
}

function onKey(event) {
  const asking = document.getElementById("hnsiteDialog");
  if (event.key === "Escape" && (!asking || asking.classList.contains("hidden"))) close();
}

function ensureModal() {
  if (modal) return modal;
  const search = h("input", {
    type: "search", id: "devAdminSearch", placeholder: "이름 또는 이메일 검색", "aria-label": "이름 또는 이메일 검색", autocomplete: "off",
    oninput: (event) => { term = event.target.value.trim(); draw(); }
  });
  modal = h("div", { id: "developerAdminModal", class: "admin-modal hidden" },
    h("div", { class: "admin-modal-backdrop", onclick: close }),
    h("section", { class: "admin-modal-dialog channel-request-modal-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": "devAdminTitle" },
      h("div", { class: "admin-modal-header" },
        h("div", {}, h("h2", { id: "devAdminTitle" }, "개발자 관리")),
        h("button", { class: "modal-close-button", type: "button", "aria-label": "닫기", onclick: close }, "×")),
      h("p", { class: "message admin-modal-message", role: "status" }),
      h("div", { class: "dev-admin-body" },
        h("div", { id: "devAdminCurrent", class: "dev-admin-list" }),
        h("div", { class: "dev-admin-list" }, search, h("div", { id: "devAdminResults", class: "dev-admin-list" })))));
  document.body.append(modal);
  return modal;
}

export async function openDeveloperManager(user) {
  me = user || me;
  ensureModal();
  term = "";
  modal.querySelector("#devAdminSearch").value = "";
  say("");
  modal.classList.remove("hidden");
  document.body.classList.add("modal-open");
  document.addEventListener("keydown", onKey);

  try {
    const snapshot = await getDocs(collection(db, "users"));
    people = snapshot.docs.map((item) => ({ uid: item.id, ...item.data() }));
    loaded = true;
  } catch (error) {
    console.error("사용자 목록 조회 실패", error);
    say(firebaseErrorMessage(error, "사용자 목록을 불러오지 못했습니다."));
  }
  if (loaded) draw();
  modal.querySelector("#devAdminSearch").focus();
}
