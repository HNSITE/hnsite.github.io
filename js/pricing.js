// 요금제 화면: 무료·유료 카드와 비교표. 숫자는 plan.js 한곳에서 가져온다.
// 로그인한 사람이면 열 수 있고, 지금 채널의 등급에는 "이용 중"이 붙는다.
// 채널 소유자·관리자는 "유료 신청"을 누를 수 있다. 신청은 planRequests/{채널 id}에 하나만 쌓이고,
// 개발자가 플랫폼 관리 화면에서 승인하면 유료로 바뀐다.

import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { initChannelMemberApproval } from "./channel-members.js";
import { initDeveloperChannelTools } from "./developer-channel-tools.js";
import { initChannelOwnerTools } from "./channel-owner-tools.js";
import { setTopbarContext } from "./topbar-menu.js";
import { firebaseErrorMessage } from "./error-messages.js";
import {
  displayRole,
  isChannelManager,
  isDeveloper,
  loadCurrentChannelContext,
  loadPlatformProfile,
  platformRoleLabel,
  watchCurrentChannelAccess
} from "./channel-context.js";
import { COMPARE, LIMITS, PRICE, REQUEST_COLLECTION, cardLines, moneyText, planInfo, planText } from "./plan.js";

const KINDS = [["free", "무료"], ["paid", "유료"]];
const NO_CHANNEL_CODES = ["NO_CHANNEL", "CHANNEL_NOT_FOUND", "CHANNEL_INACTIVE"];

let channelDoc = null;
let session = null; // { user, profile, context } 신청할 때 쓴다
let request = null; // 이 채널의 대기 중인 유료 신청
let busy = false;
let stopChannelAccessWatcher = null;

const loadingPanel = document.getElementById("loadingPanel");
const content = document.getElementById("pricingContent");
const cardsHost = document.getElementById("pricingCards");
const compareHost = document.getElementById("pricingCompare");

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

// 지금 채널이 어느 쪽 칸에 있는지. 베타·체험·만료는 유료 칸에 놓는다.
function current() {
  if (!channelDoc) return { kind: null, plan: null };
  const plan = planInfo(channelDoc);
  return { kind: plan.free ? "free" : "paid", plan };
}

function pill(kind, now) {
  if (now.kind === kind) {
    const { plan } = now;
    if (plan.expired) return h("span", { class: "pr-pill bad" }, "만료");
    return h("span", { class: "pr-pill on" }, plan.free ? "이용 중" : `이용 중 · ${planText(plan)}`);
  }
  return kind === "paid" ? h("span", { class: "pr-pill rec" }, "추천") : null;
}

function flash(text, bad = false) {
  const node = h("div", { class: `pr-toast${bad ? " bad" : ""}`, role: "status" }, text);
  document.body.append(node);
  setTimeout(() => node.remove(), bad ? 5000 : 2600);
}

async function sendRequest() {
  if (busy || !session) return;
  busy = true;
  draw();
  const { user, profile, context } = session;
  try {
    await setDoc(doc(db, REQUEST_COLLECTION, context.channelId), {
      channelId: context.channelId,
      channelName: context.channel?.name || "",
      requesterUid: user.uid,
      requesterName: profile?.name || user.displayName || "",
      status: "pending",
      createdAt: serverTimestamp()
    });
    request = { status: "pending" };
    flash("유료를 신청했습니다.");
  } catch (error) {
    console.error("유료 신청 실패", error);
    flash(error?.code === "permission-denied" ? "이미 신청했거나 신청할 수 없는 채널입니다." : firebaseErrorMessage(error, "신청하지 못했습니다."), true);
  }
  busy = false;
  draw();
}

async function cancelRequest() {
  if (busy || !session) return;
  busy = true;
  draw();
  try {
    await deleteDoc(doc(db, REQUEST_COLLECTION, session.context.channelId));
    request = null;
    flash("신청을 취소했습니다.");
  } catch (error) {
    console.error("신청 취소 실패", error);
    flash(firebaseErrorMessage(error, "취소하지 못했습니다."), true);
  }
  busy = false;
  draw();
}

// 유료 카드 맨 아래 버튼. 소유자·관리자에게만 보이고, 이미 유료이면 없다.
function actions(kind, now) {
  if (kind !== "paid" || !session || !isChannelManager(session.context)) return null;
  if (now.kind === "paid" && !now.plan.expired) return null;
  if (request) {
    return h("div", { class: "pr-actions" },
      h("span", { class: "pr-btn done", "aria-disabled": "true" }, "신청함"),
      h("button", { type: "button", class: "pr-btn ghost", disabled: busy, onclick: cancelRequest }, "취소"));
  }
  return h("div", { class: "pr-actions" },
    h("button", { type: "button", class: "pr-btn", disabled: busy, onclick: sendRequest }, "유료 신청"));
}

function drawCards() {
  const now = current();
  cardsHost.replaceChildren(...KINDS.map(([kind, name]) => h("article", { class: `pr-card ${kind}${now.kind === kind ? " mine" : ""}`, "aria-current": now.kind === kind ? "true" : false },
    h("header", {}, h("h2", {}, name), pill(kind, now)),
    h("p", { class: "pr-price" }, h("b", {}, moneyText(PRICE[kind])), h("span", {}, "/월")),
    h("ul", {}, cardLines(kind).map((line, index) => h("li", { class: kind === "paid" && index === 0 ? "lead" : "" }, line))),
    actions(kind, now))));
}

function drawCompare() {
  const now = current();
  const mark = (kind) => (now.kind === kind ? "cur" : "");
  compareHost.replaceChildren(h("table", { class: "pr-table" },
    h("thead", {}, h("tr", {}, h("th", {}, "항목"), ...KINDS.map(([kind, name]) => h("th", { class: mark(kind) }, name)))),
    h("tbody", {}, COMPARE.map(([label, value]) => (value
      ? h("tr", {}, h("td", {}, label), ...KINDS.map(([kind]) => h("td", { class: mark(kind) }, value(LIMITS[kind]))))
      : h("tr", { class: "group" }, h("th", { colspan: "3" }, label)))))));
}

function draw() {
  drawCards();
  drawCompare();
}

window.addEventListener("hnsite:channel-updated", (event) => {
  if (!channelDoc) return;
  channelDoc = event.detail?.channel || channelDoc;
  // 승인되어 유료가 되면 대기 중이던 신청은 사라진다.
  if (!planInfo(channelDoc).free && !planInfo(channelDoc).expired) request = null;
  draw();
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return location.replace("./index.html");

  try {
    const profile = await loadPlatformProfile(user);
    let context = null;
    try {
      context = await loadCurrentChannelContext(user, profile);
    } catch (error) {
      // 채널을 아직 고르지 않은 개발자도 요금제는 볼 수 있다.
      if (!NO_CHANNEL_CODES.includes(error.code) || !isDeveloper(profile)) throw error;
    }

    setTopbarContext({ user, profile, context });
    await initDeveloperChannelTools(user, profile, context);
    if (context) {
      initChannelOwnerTools(user, profile, context);
      stopChannelAccessWatcher?.();
      stopChannelAccessWatcher = watchCurrentChannelAccess(user, profile, context);
      initChannelMemberApproval(context);
      channelDoc = context.channel;
      session = { user, profile, context };
      if (isChannelManager(context)) {
        try {
          const saved = await getDoc(doc(db, REQUEST_COLLECTION, context.channelId));
          request = saved.exists() ? saved.data() : null;
        } catch (error) {
          console.error("유료 신청 조회 실패", error);
        }
      }
    }

    document.getElementById("userEmail").textContent = user.email || "";
    document.getElementById("currentChannelName").textContent = context?.channel?.name || "HNSITE";
    const roleBadge = document.getElementById("roleBadge");
    roleBadge.textContent = context ? displayRole(context) : platformRoleLabel(profile);
    roleBadge.dataset.role = isDeveloper(profile) ? "developer" : context?.member?.role;

    draw();
    loadingPanel.classList.add("hidden");
    content.classList.remove("hidden");
  } catch (error) {
    console.error(error);
    if (NO_CHANNEL_CODES.includes(error.code)) return location.replace("./channels.html");
    loadingPanel.replaceChildren(
      h("h2", {}, "열 수 없습니다."),
      h("p", {}, firebaseErrorMessage(error, error.message || "요금제를 열 수 없습니다.")),
      h("a", { class: "service-button inline-button", href: "./app.html" }, "메인으로 돌아가기"));
  }
});

document.getElementById("logoutButton").addEventListener("click", async () => {
  stopChannelAccessWatcher?.();
  await signOut(auth);
  location.replace("./index.html");
});
