import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase, ref, set, get, onValue, push, update, query, orderByChild, equalTo, onDisconnect } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const firebaseConfig = {
  apiKey: "AIzaSyCY5YWq05jhm6GcisOK39zh9H63LSRPWLE",
  authDomain: "jovston-f32b8.firebaseapp.com",
  databaseURL: "https://jovston-f32b8-default-rtdb.firebaseio.com",
  projectId: "jovston-f32b8",
  storageBucket: "jovston-f32b8.firebasestorage.app",
  messagingSenderId: "1000904247804",
  appId: "1:1000904247804:web:ff0fb54c79fd5fc31a0a79"
};

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
const auth = getAuth(app);
const root = document.getElementById("root");

const state = {
  uid: null,
  me: null,
  active: null,
  messages: [],
  friends: [],
  userCache: {},
  unread: {},
  lastPreview: {},
  chatUnsub: null,
  usersUnsub: null,
  searchTimer: null,
  sending: false
};

const esc = (s) => {
  const d = document.createElement("div");
  d.textContent = s ?? "";
  return d.innerHTML;
};
const initials = (name) => (name || "?").slice(0, 1).toUpperCase();
const fmtTime = (ts) => {
  const d = new Date(ts || Date.now());
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const fmtDay = (ts) => new Date(ts || Date.now()).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
const userRef = (uid) => ref(db, `users/${uid}`);
const chatId = (a, b) => [a, b].sort().join("__");
const chatRef = (uid) => ref(db, `chats/${chatId(state.uid, uid)}`);

async function authUser() {
  await signInAnonymously(auth);
  state.uid = auth.currentUser.uid;
}

async function setPresence(online) {
  if (!state.uid) return;
  try {
    await update(userRef(state.uid), { online, lastSeen: Date.now() });
  } catch (e) { console.warn("presence", e); }
}

async function preparePresence() {
  try {
    await onDisconnect(userRef(state.uid)).update({ online: false, lastSeen: Date.now() });
  } catch (e) { console.warn("onDisconnect", e); }
  await setPresence(true);
}

async function loadCurrentUser() {
  const s = await get(userRef(state.uid));
  if (!s.exists() || !s.val()?.name) return false;
  state.me = s.val().name;
  return true;
}

async function usernameAvailable(name) {
  const q = query(ref(db, "users"), orderByChild("lower"), equalTo(name.toLowerCase()));
  const s = await get(q);
  let taken = false;
  s.forEach(x => { if (x.key !== state.uid) taken = true; });
  return !taken;
}

async function createAccount(name) {
  if (!(await usernameAvailable(name))) throw new Error("Это имя уже занято");
  await set(userRef(state.uid), {
    name,
    lower: name.toLowerCase(),
    online: true,
    lastSeen: Date.now(),
    createdAt: Date.now()
  });
  state.me = name;
  localStorage.setItem("jovston_name", name);
}

function render() {
  if (!state.me) return renderOnboard();
  renderMessenger();
}

function renderOnboard() {
  root.innerHTML = `
    <div class="onboard">
      <div class="onboard-card">
        <div class="brand-mark">J</div>
        <h1>Jovston</h1>
        <p>Красивый личный мессенджер. Создайте уникальное имя и находите друзей по username.</p>
        <input id="nameInput" maxlength="20" autocomplete="off" placeholder="например, arman_01">
        <button id="startBtn">Создать аккаунт</button>
        <div id="onboardErr" class="onboard-err"></div>
      </div>
    </div>`;

  const input = document.getElementById("nameInput");
  const btn = document.getElementById("startBtn");
  const err = document.getElementById("onboardErr");

  const submit = async () => {
    const name = input.value.trim();
    err.textContent = "";
    if (!/^[a-zA-Z0-9_]{2,20}$/.test(name)) {
      err.textContent = "2–20 символов: латинские буквы, цифры и _";
      return;
    }
    btn.disabled = true;
    try {
      await createAccount(name);
      await preparePresence();
      startRealtime();
      renderMessenger();
    } catch (e) {
      err.textContent = e.message || "Не удалось создать аккаунт";
      btn.disabled = false;
    }
  };
  btn.onclick = submit;
  input.onkeydown = e => { if (e.key === "Enter") submit(); };
  input.focus();
}

function renderMessenger() {
  root.innerHTML = `
    <div class="app ${state.active ? "chat-open" : ""}">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark">J</div>
          <div><div class="brand-name">Jovston</div><div class="brand-sub">PRIVATE MESSENGER</div></div>
        </div>
        <div class="me-row">
          <div class="avatar avatar-self">${esc(initials(state.me))}</div>
          <div class="me-info"><b>${esc(state.me)}</b><small><span class="my-online-dot"></span> в сети</small></div>
          <button class="tiny-btn" id="profileBtn" title="Профиль">⋮</button>
        </div>
        <div class="search-box"><span>⌕</span><input id="userSearch" placeholder="Найти друга по имени…" autocomplete="off"></div>
        <div id="searchResults" class="search-results"></div>
        <div class="section-title">Мои чаты</div>
        <div id="friendList" class="friend-list"></div>
      </aside>
      <main class="chat">${state.active ? chatHtml() : emptyChatHtml()}</main>
    </div>`;

  drawFriends();
  bindSidebar();
  if (state.active) {
    bindChat();
    drawMessages();
    updateActivePresence();
  }
}

function emptyChatHtml() {
  return `<div class="empty-chat"><div class="empty-mark">J</div><h2>Jovston</h2><p>Найдите друга через поиск слева и начните личный разговор.</p><div class="empty-hint">Сообщения доставляются в реальном времени</div></div>`;
}

function chatHtml() {
  const u = state.userCache[state.active.uid] || {};
  return `
    <header class="chat-header">
      <button class="back-btn" id="backBtn">‹</button>
      <div class="avatar">${esc(initials(state.active.name))}</div>
      <div class="head-info"><div class="chat-header-name">${esc(state.active.name)}</div><div id="presenceText" class="chat-header-status">${u.online ? "в сети" : "был(а) недавно"}</div></div>
      <div class="chat-actions"><button class="chat-action" title="Информация" id="infoBtn">ⓘ</button></div>
    </header>
    <main class="messages" id="messagesBox"></main>
    <div class="composer">
      <textarea id="draftInput" rows="1" maxlength="4000" placeholder="Напишите сообщение…"></textarea>
      <button class="send-btn" id="sendBtn" title="Отправить"><svg viewBox="0 0 24 24"><path d="M3 11L21 3L13 21L11 13L3 11Z"/></svg></button>
    </div>`;
}

function bindSidebar() {
  const search = document.getElementById("userSearch");
  search?.addEventListener("input", e => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => searchUsers(e.target.value), 180);
  });
  document.getElementById("profileBtn")?.addEventListener("click", () => {
    alert(`Ваш username: ${state.me}\n\nДруг может найти вас через поиск по этому имени.`);
  });
}

async function searchUsers(term) {
  const box = document.getElementById("searchResults");
  if (!box) return;
  term = term.trim().toLowerCase();
  if (!term) { box.innerHTML = ""; return; }
  box.innerHTML = `<div class="search-loading">Поиск пользователей…</div>`;
  try {
    // Exact/prefix query when possible; the fallback reads the user index for contains search.
    const s = await get(ref(db, "users"));
    const found = [];
    s.forEach(x => {
      const u = x.val() || {};
      if (x.key !== state.uid && u.name && u.name.toLowerCase().includes(term)) found.push({ uid: x.key, ...u });
    });
    found.sort((a, b) => {
      const ap = a.lower.startsWith(term) ? 0 : 1;
      const bp = b.lower.startsWith(term) ? 0 : 1;
      return ap - bp || a.name.localeCompare(b.name);
    });
    box.innerHTML = found.slice(0, 15).map(u => `
      <button class="search-user" data-uid="${esc(u.uid)}" data-name="${esc(u.name)}">
        <span class="avatar">${esc(initials(u.name))}</span>
        <span class="search-user-text"><b>${esc(u.name)}</b><small>${u.online ? "● в сети" : "был(а) недавно"}</small></span>
        <span class="search-arrow">›</span>
      </button>`).join("") || `<div class="search-empty">Никого не нашли</div>`;
    box.querySelectorAll(".search-user").forEach(btn => btn.onclick = () => {
      box.innerHTML = "";
      openChat({ uid: btn.dataset.uid, name: btn.dataset.name });
    });
  } catch (e) {
    console.error(e);
    box.innerHTML = `<div class="search-empty">Поиск временно недоступен</div>`;
  }
}

function drawFriends() {
  const box = document.getElementById("friendList");
  if (!box) return;
  if (!state.friends.length) {
    box.innerHTML = `<div class="empty-friends"><div class="empty-friends-icon">⌕</div>Найдите друга через поиск выше.<br>После первого сообщения чат появится здесь.</div>`;
    return;
  }
  box.innerHTML = state.friends.map(f => {
    const u = state.userCache[f.uid] || f;
    const unread = state.unread[f.uid] || 0;
    const preview = state.lastPreview[f.uid] || "Начните разговор";
    return `<button class="friend-item ${state.active?.uid === f.uid ? "active" : ""}" data-uid="${esc(f.uid)}">
      <span class="avatar">${esc(initials(f.name))}</span>
      <span class="friend-meta"><span class="friend-name"><span class="presence ${u.online ? "online" : ""}"></span>${esc(f.name)}</span><span class="friend-preview">${esc(preview)}</span></span>
      ${unread ? `<span class="unread">${unread > 99 ? "99+" : unread}</span>` : ""}
    </button>`;
  }).join("");
  box.querySelectorAll(".friend-item").forEach(btn => {
    const f = state.friends.find(x => x.uid === btn.dataset.uid);
    if (f) btn.onclick = () => openChat(f);
  });
}

function saveFriends() { localStorage.setItem("jovston_friends", JSON.stringify(state.friends)); }
function loadFriends() {
  try { state.friends = JSON.parse(localStorage.getItem("jovston_friends") || "[]"); } catch { state.friends = []; }
  state.friends = state.friends.filter(f => f?.uid && f?.name && f.uid !== state.uid);
}

async function addFriend(friend) {
  if (!friend?.uid || friend.uid === state.uid) return;
  if (!state.friends.some(f => f.uid === friend.uid)) {
    state.friends.unshift({ uid: friend.uid, name: friend.name });
    saveFriends();
  }
  state.userCache[friend.uid] = friend;
}

function openChat(friend) {
  if (!friend?.uid || friend.uid === state.uid) return;
  addFriend(friend);
  state.active = { uid: friend.uid, name: friend.name };
  state.unread[friend.uid] = 0;
  history.replaceState(null, "", `${location.pathname}${location.search}#chat/${encodeURIComponent(friend.uid)}`);
  if (state.chatUnsub) state.chatUnsub();
  state.chatUnsub = null;
  renderMessenger();
  subscribeChat(friend.uid);
}

function subscribeChat(friendUid) {
  const r = chatRef(friendUid);
  state.chatUnsub = onValue(r, async snapshot => {
    const data = snapshot.val() || {};
    state.messages = Object.entries(data).map(([id, v]) => ({ id, ...v })).sort((a, b) => (a.ts || 0) - (b.ts || 0));
    const incomingUnread = state.messages.filter(m => m.from === friendUid && !m.read);
    const updates = {};
    incomingUnread.forEach(m => updates[`${m.id}/read`] = true);
    if (Object.keys(updates).length) {
      try { await update(r, updates); } catch (e) { console.warn("read", e); }
    }
    state.unread[friendUid] = 0;
    const last = state.messages[state.messages.length - 1];
    if (last) state.lastPreview[friendUid] = last.from === state.uid ? `Вы: ${last.text}` : last.text;
    drawMessages();
    drawFriends();
  }, err => console.error("chat realtime", err));
}

function drawMessages() {
  const box = document.getElementById("messagesBox");
  if (!box) return;
  if (!state.messages.length) {
    box.innerHTML = `<div class="chat-empty"><div class="chat-empty-icon">✦</div><b>Начните разговор</b><span>Напишите первое сообщение ${esc(state.active?.name || "другу")}.</span></div>`;
    return;
  }
  let html = "", day = null;
  for (const m of state.messages) {
    const d = fmtDay(m.ts);
    if (d !== day) { html += `<div class="day-divider">${esc(d)}</div>`; day = d; }
    const mine = m.from === state.uid;
    html += `<div class="bubble-row ${mine ? "mine" : ""}"><div class="bubble">${esc(m.text)}<span class="bubble-time">${fmtTime(m.ts)}${mine ? `<span class="ticks ${m.read ? "read" : ""}">✓✓</span>` : ""}</span></div></div>`;
  }
  box.innerHTML = html;
  box.scrollTop = box.scrollHeight;
}

function bindChat() {
  document.getElementById("backBtn")?.addEventListener("click", () => {
    if (state.chatUnsub) state.chatUnsub();
    state.chatUnsub = null;
    state.active = null;
    history.replaceState(null, "", location.pathname + location.search);
    renderMessenger();
  });
  document.getElementById("infoBtn")?.addEventListener("click", () => alert(`Username: ${state.active.name}\n\nЛичный чат Jovston`));
  const input = document.getElementById("draftInput");
  const btn = document.getElementById("sendBtn");
  btn?.addEventListener("click", send);
  input?.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
  });
  input?.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight, 120) + "px";
  });
  input?.focus();
}

async function send() {
  if (state.sending || !state.active) return;
  const input = document.getElementById("draftInput");
  const text = input?.value.trim();
  if (!text) return;
  state.sending = true;
  const btn = document.getElementById("sendBtn");
  if (btn) btn.disabled = true;
  try {
    const message = push(chatRef(state.active.uid));
    await set(message, { from: state.uid, to: state.active.uid, text, ts: Date.now(), read: false });
    input.value = "";
    input.style.height = "auto";
  } catch (e) {
    console.error(e);
    alert("Сообщение не отправлено: " + e.message);
  } finally {
    state.sending = false;
    if (btn) btn.disabled = false;
    input?.focus();
  }
}

function startRealtime() {
  loadFriends();
  if (state.usersUnsub) state.usersUnsub();
  state.usersUnsub = onValue(ref(db, "users"), snapshot => {
    snapshot.forEach(x => {
      const u = x.val();
      if (u?.name) state.userCache[x.key] = { uid: x.key, ...u };
    });
    drawFriends();
    updateActivePresence();
  });
}

function updateActivePresence() {
  if (!state.active) return;
  const u = state.userCache[state.active.uid];
  const el = document.getElementById("presenceText");
  if (el) el.textContent = u?.online ? "в сети" : "был(а) недавно";
}

function restoreHashChat() {
  const m = location.hash.match(/^#chat\/(.+)$/);
  if (!m) return;
  const uid = decodeURIComponent(m[1]);
  const friend = state.friends.find(f => f.uid === uid) || state.userCache[uid];
  if (friend && friend.uid !== state.uid) openChat({ uid: friend.uid, name: friend.name });
}

async function init() {
  try {
    await authUser();
    if (await loadCurrentUser()) {
      loadFriends();
      startRealtime();
      await preparePresence();
      renderMessenger();
      restoreHashChat();
    } else {
      renderOnboard();
    }
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="onboard"><div class="onboard-card"><h1>Ошибка подключения</h1><p>${esc(e.message)}</p><div class="hint">В Firebase включите Authentication → Anonymous и настройте Realtime Database Rules.</div></div></div>`;
  }
}

window.addEventListener("hashchange", restoreHashChat);
window.addEventListener("beforeunload", () => setPresence(false));
init();
