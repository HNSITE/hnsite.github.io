// 요금제 화면: Free·Basic·Pro 카드와 비교표. 숫자는 plan.js 한곳에서 가져온다.
// 로그인한 사람이면 열 수 있고, 지금 채널의 등급에는 "이용 중"이 붙는다.
// 채널 소유자·관리자는 Basic·Pro 카드의 신청 버튼을 누를 수 있다. 신청은 planRequests/{채널 id}에 하나만 쌓이고
// (plan 값이 신청한 등급), 개발자가 플랫폼 관리 화면에서 승인하면 그 등급으로 바뀐다.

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
import { COMPARE, LIMITS, PRICE, REQUEST_COLLECTION, TIERS, TIER_LABEL, cardLines, moneyText, planInfo, requestTier } from "./plan.js";

const KINDS = TIERS.map((tier) => [tier, TIER_LABEL[tier]]);
const rank = (tier) => TIERS.indexOf(tier);
const NO_CHANNEL_CODES = ["NO_CHANNEL", "CHANNEL_NOT_FOUND", "CHANNEL_INACTIVE"];

let channelDoc = null;
let session = null; // { user, profile, context } 신청할 때 쓴다
let request = null; // 이 채널의 대기 중인 유료 신청 (plan: 신청한 등급)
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

// 지금 채널이 어느 칸에 있는지. 베타·체험은 Pro 칸에 놓고, 만료는 만료되기 전 등급의 칸에 놓는다.
function current() {
  if (!channelDoc) return { kind: null, plan: null };
  const plan = planInfo(channelDoc);
  return { kind: plan.tier, plan };
}

function pill(kind, now) {
  if (now.kind === kind) {
    const { plan } = now;
    if (plan.expired) return h("span", { class: "pr-pill bad" }, "만료");
    const parts = ["이용 중"];
    if (plan.status === "beta" || plan.status === "trial") parts.push(plan.label);
    if (plan.endsAt !== null && !plan.free) parts.push(`${Math.max(plan.daysLeft, 0)}일 남음`);
    return h("span", { class: "pr-pill on" }, parts.join(" · "));
  }
  return kind === "paid" ? h("span", { class: "pr-pill rec" }, "추천") : null;
}

function flash(text, bad = false) {
  const node = h("div", { class: `pr-toast${bad ? " bad" : ""}`, role: "status" }, text);
  document.body.append(node);
  setTimeout(() => node.remove(), bad ? 5000 : 2600);
}

async function sendRequest(tier) {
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
      plan: tier,
      status: "pending",
      createdAt: serverTimestamp()
    });
    request = { status: "pending", plan: tier };
    flash(`${TIER_LABEL[tier]} 신청을 보냈습니다.`);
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

// Basic·Pro 카드 맨 아래 버튼. 소유자·관리자에게만 보인다.
// 지금 등급과 같거나 낮은 카드에는 없고, 이미 신청했으면 신청한 카드에만 "신청함"이 보인다.
function actions(kind, now) {
  if (kind === "free" || !session || !isChannelManager(session.context)) return null;
  if (!now.plan.expired && rank(now.kind) >= rank(kind)) return null;
  if (request) {
    if (requestTier(request) !== kind) return null;
    return h("div", { class: "pr-actions" },
      h("span", { class: "pr-btn done", "aria-disabled": "true" }, "신청함"),
      h("button", { type: "button", class: "pr-btn ghost", disabled: busy, onclick: cancelRequest }, "취소"));
  }
  return h("div", { class: "pr-actions" },
    h("button", { type: "button", class: "pr-btn", disabled: busy, onclick: () => sendRequest(kind) }, `${TIER_LABEL[kind]} 신청`));
}

function drawCards() {
  const now = current();
  cardsHost.replaceChildren(...KINDS.map(([kind, name]) => h("article", { class: `pr-card ${kind}${now.kind === kind ? " mine" : ""}`, "aria-current": now.kind === kind ? "true" : false },
    h("header", {}, h("h2", {}, name), pill(kind, now)),
    h("p", { class: "pr-price" }, h("b", {}, moneyText(PRICE[kind])), h("span", {}, "/월")),
    h("ul", {}, cardLines(kind).map((line, index) => h("li", { class: kind !== "free" && index === 0 ? "lead" : "" }, line))),
    actions(kind, now))));
}

function drawCompare() {
  const now = current();
  const mark = (kind) => (now.kind === kind ? "cur" : "");
  compareHost.replaceChildren(h("table", { class: "pr-table" },
    h("thead", {}, h("tr", {}, h("th", {}, "항목"), ...KINDS.map(([kind, name]) => h("th", { class: mark(kind) }, name)))),
    h("tbody", {}, COMPARE.map(([label, value]) => (value
      ? h("tr", {}, h("td", {}, label), ...KINDS.map(([kind]) => h("td", { class: mark(kind) }, value(LIMITS[kind]))))
      : h("tr", { class: "group" }, h("th", { colspan: String(KINDS.length + 1) }, label)))))));
}

function draw() {
  drawCards();
  drawCompare();
}

window.addEventListener("hnsite:channel-updated", (event) => {
  if (!channelDoc) return;
  channelDoc = event.detail?.channel || channelDoc;
  // 신청한 등급(또는 더 높은 등급)으로 승인되면 대기 중이던 신청은 사라진다.
  const have = planInfo(channelDoc);
  if (request && !have.free && !have.expired && rank(have.tier) >= rank(requestTier(request))) request = null;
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
