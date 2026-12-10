/* messages.js - chat list and chat window. Shared plumbing comes from common.js. */
import {
  auth, request, safe, trackAuth, onAuthStateChanged,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile
} from "./common.js";

const $ = id => document.getElementById(id);

const app = $("app");
const listEl = $("chatList");
const thread = $("thread");
const input = $("msgInput");
const sendBtn = $("sendBtn");

let user = null;
let conversations = [];
let current = null;
let loadedMessages = [];
let sending = false;
let messagesSeq = 0;
let olderRows = [];            // earlier pages the user loaded with "Load earlier messages"
let olderCursor = null;        // created_at cursor for the next older page (null = no more)
let lastSig = "";
let threadReady = false;     // true once the open chat has been drawn from the server
let authMode = "login";

function initials(name){
  return String(name || "User")
    .trim().split(/\s+/).slice(0,2)
    .map(x => x[0] || "").join("").toUpperCase();
}

function toast(message){
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}

function formatTime(value){
  if(!value) return "";
  let date = typeof value === "number"
    ? new Date(value < 1000000000000 ? value * 1000 : value)
    : new Date(value);
  if(isNaN(date.getTime())) return "";
  const today = new Date();
  if(date.toDateString() === today.toDateString()){
    return date.toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
  }
  return date.toLocaleDateString([], {day:"numeric",month:"short"});
}

function formatStamp(value){
  if(!value) return "";
  let date = typeof value === "number"
    ? new Date(value < 1000000000000 ? value * 1000 : value)
    : new Date(value);
  if(isNaN(date.getTime())) return "";
  return date.toLocaleString([], {
    day:"numeric",month:"short",hour:"numeric",minute:"2-digit"
  });
}

/* NORMALIZE BACKEND DATA */
function normalizeConversation(item){
  return {
    id: String(item.id || item.conversation_id || ""),
    otherUserId: String(
      item.other_user_id ||
      item.user_id ||
      item.contact?.uid ||
      item.other_user?.uid ||
      ""
    ),
    name:
      item.other_user_name ||
      item.other_user?.name ||
      item.contact?.name ||
      item.name ||
      "FarmLink user",
    lastMessage:
      item.last_message ||
      item.latest_message ||
      item.lastMessage ||
      "",
    updatedAt:
      item.updated_at ||
      item.last_message_at ||
      item.updatedAt ||
      null,
    unread: Number(item.unread_count || item.unread || 0),
    postTitle: item.post_title || item.postTitle || ""
  };
}

function normalizeMessage(item){
  return {
    id: String(item.id || item.message_id || ""),
    senderId: String(
      item.sender_id ||
      item.sender_uid ||
      item.uid ||
      ""
    ),
    text: String(item.message || item.text || ""),
    createdAt: item.created_at || item.timestamp || item.created || null
  };
}

/* LOAD CONVERSATIONS */
async function loadConversations(silent = false){
  if(!silent) listEl.innerHTML = `<div class="empty"><p>Loading conversations...</p></div>`;

  try{
    const data = await request("/api/messages/conversations");
    const rows = Array.isArray(data)
      ? data
      : (data.conversations || []);

    conversations = rows
      .map(normalizeConversation)
      .filter(x => x.id)
      .sort((a,b) => {
        const ta = new Date(a.updatedAt || 0).getTime() || 0;
        const tb = new Date(b.updatedAt || 0).getTime() || 0;
        return tb - ta;
      });

    renderConversationList();
  }catch(error){
    console.error(error);
    if(silent) return;
    listEl.innerHTML = `
      <div class="empty">
        <h3>Couldn't load conversations</h3>
        <p>${safe(error.message)}</p>
        <a href="#" class="link" id="retryChats">Try again</a>
      </div>`;
    $("retryChats")?.addEventListener("click", e => {
      e.preventDefault();
      loadConversations();
    });
  }
}

/* RENDER CONVERSATION LIST */
function renderConversationList(){
  const query = $("searchChats").value.trim().toLowerCase();

  const rows = conversations.filter(c =>
    c.name.toLowerCase().includes(query) ||
    c.lastMessage.toLowerCase().includes(query)
  );

  if(!rows.length){
    listEl.innerHTML = query
      ? `<div class="empty"><p>No conversations found.</p></div>`
      : `
        <div class="empty">
          <div class="ring">✉</div>
          <h3>No messages yet</h3>
          <p>Tap Message on a post to start a conversation.</p>
          <a class="link" href="explore.html">Explore posts</a>
        </div>`;
    return;
  }

  listEl.innerHTML = rows.map(c => `
    <button class="chat-item ${c.unread ? "unread" : ""} ${
      current?.id === c.id ? "active" : ""
    }" data-id="${safe(c.id)}">
      <div class="avatar lg">${safe(initials(c.name))}</div>
      <div class="chat-info">
        <div class="chat-name">${safe(c.name)}</div>
        <div class="chat-last">${safe(c.lastMessage || c.postTitle || "Start a conversation")}</div>
      </div>
      <div class="chat-side">
        <span class="chat-time">${safe(formatTime(c.updatedAt))}</span>
        ${c.unread ? '<span class="dot"></span>' : ""}
      </div>
    </button>
  `).join("");
}

/* OPEN CHAT */
async function openConversation(conversation){
  if(!conversation?.id) return;

  current = conversation;
  current.unread = 0;
  loadedMessages = [];
  olderRows = []; olderCursor = null; lastSig = "";
  threadReady = false;
  app.classList.add("show-chat");
  document.body.classList.add("in-chat");

  $("chatView").style.display = "flex";
  $("headAvatar").textContent = initials(conversation.name);
  $("headName").textContent = conversation.name;
  $("headSub").textContent = conversation.postTitle
    ? "About: " + conversation.postTitle
    : "";

  input.value = "";
  sendBtn.disabled = true;

  renderConversationList();
  renderMessages();

  await loadMessages(conversation.id);
}

/* LOAD MESSAGES */
async function loadMessages(conversationId, silent = false){
  const mySeq = silent ? messagesSeq : ++messagesSeq;   // background refresh never cancels a real load

  if(!silent) thread.innerHTML = `<div class="empty"><p>Loading messages...</p></div>`;

  try{
    const data = await request(
      "/api/messages/conversations/" +
      encodeURIComponent(conversationId) + "/messages?limit=50"
    );

    if(current?.id !== conversationId || mySeq !== messagesSeq) return;

    const rows = Array.isArray(data)
      ? data
      : (data.messages || []);

    const unsent = loadedMessages.filter(m => m.status);
    const fresh = rows.map(normalizeMessage).filter(m => m.text);
    const sig = fresh.length + ":" + (fresh.at(-1)?.id || "");
    if(silent && threadReady && sig === lastSig && !unsent.length) return;   // nothing new: leave the screen alone
    if(!threadReady) olderCursor = data.next_before ?? null;
    lastSig = sig;
    const freshIds = new Set(fresh.map(x => x.id));
    loadedMessages = olderRows.filter(x => !freshIds.has(x.id)).concat(fresh, unsent);
    threadReady = true;

    renderMessages();
  }catch(error){
    console.error(error);
    if(silent) return;                        // a failed background refresh stays quiet
    if(current?.id !== conversationId || mySeq !== messagesSeq) return;
    thread.innerHTML = `
      <div class="empty">
        <h3>Couldn't load messages</h3>
        <p>${safe(error.message)}</p>
      </div>`;
  }
}

/* RENDER MESSAGES */
function renderMessages(){
  if(!current) return;

  if(!loadedMessages.length){
    thread.innerHTML = `
      <div class="intro">
        <div class="avatar xl">${safe(initials(current.name))}</div>
        <strong>${safe(current.name)}</strong>
        <span>FarmLink user</span>
      </div>
      <div class="empty">
        <h3>Start the conversation</h3>
        <p>Send a message to begin chatting.</p>
      </div>`;
    return;
  }

  let html = (olderCursor ? '<button type="button" class="older-btn" data-older>Load earlier messages</button>' : "") + `
    <div class="intro">
      <div class="avatar xl">${safe(initials(current.name))}</div>
      <strong>${safe(current.name)}</strong>
      <span>FarmLink user</span>
    </div>`;

  const seen = new Set();
  loadedMessages.forEach(message => {
    if(message.id && !message.id.startsWith("tmp-")){
      if(seen.has(message.id)) return;
      seen.add(message.id);
    }
    const mine = message.senderId === user?.uid;

    html += `
      <div class="stamp">${safe(formatStamp(message.createdAt))}</div>
      <div class="msg ${mine ? "me" : ""} ${message.status === "sending" ? "pending" : ""} ${message.status === "failed" ? "failed" : ""}">
        ${safe(message.text)}
      </div>
      ${message.status === "sending" ? '<div class="msg-status">Sending…</div>' : ""}
      ${message.status === "failed" ? `<button type="button" class="msg-status err" data-retry="${safe(message.id)}">Not sent · tap to retry</button>` : ""}`;
  });

  thread.innerHTML = html;
  thread.scrollTop = thread.scrollHeight;
}

/* Show the full chat screen straight away (before any network call) */
function enterChatShell(){
  app.classList.add("show-chat");
  document.body.classList.add("in-chat");
  $("chatView").style.display = "flex";
  $("headAvatar").textContent = "";
  $("headName").textContent = "Opening chat…";
  $("headSub").textContent = "";
  sendBtn.disabled = true;
  thread.innerHTML = `<div class="empty"><p>Opening chat…</p></div>`;
}

/* OPEN OR CREATE CONVERSATION FROM A POST */
async function openOrCreateFromPost(){
  const params = new URLSearchParams(location.search);
  const targetUserId = params.get("userId");
  const postId = params.get("postId");
  const postType = params.get("postType") || "equipment";

  if(!targetUserId) return;
  if(targetUserId === user.uid){
    toast("You cannot message yourself.");
    history.replaceState(null,"","messages.html");
    return;
  }

  try{
    const data = await request("/api/messages/conversations/open", {
      method:"POST",
      body:{
        user_id:targetUserId,
        post_id:postId || null,
        post_type:postType
      }
    });

    const raw = data.conversation || data;
    const conversation = normalizeConversation(raw);

    if(!conversation.id){
      throw new Error("The backend did not return a conversation ID.");
    }

    const existing = conversations.find(c => c.id === conversation.id);
    if(existing){
      Object.assign(existing, conversation);
    }else{
      conversations.unshift(conversation);
    }

    history.replaceState(null,"","messages.html");
    renderConversationList();
    await openConversation(conversation);

  }catch(error){
    console.error(error);
    toast(error.message || "Couldn't open conversation.");
    showList();
  }
}

/* SEND MESSAGE */
/* SEND MESSAGE: appears at once as "Sending…", delivered in the background */
let tmpSeq = 0;
let sendChain = Promise.resolve();

function queueSend(m, convId){
  sendChain = sendChain.then(() => deliver(m, convId));
}

async function deliver(m, convId){
  m.status = "sending";
  if(current?.id === convId) renderMessages();
  try{
    const data = await request("/api/messages/send", {
      method:"POST",
      body:{ conversation_id:convId, message:m.text }
    });
    const real = normalizeMessage(data.message || data);
    if(real.id) m.id = real.id;
    if(real.createdAt) m.createdAt = real.createdAt;
    delete m.status;
    const c = conversations.find(x => x.id === convId);
    if(c){ c.lastMessage = m.text; c.updatedAt = m.createdAt; }
    renderConversationList();
  }catch(error){
    m.status = "failed";
    toast(error.message || "Message not sent.");
  }
  if(current?.id === convId) renderMessages();
}

$("composer").addEventListener("submit", event => {
  event.preventDefault();
  const text = input.value.trim();
  if(!text || !current || !user) return;

  const m = { id:"tmp-" + (++tmpSeq), senderId:user.uid, text, createdAt:Date.now(), status:"sending" };
  loadedMessages.push(m);
  input.value = "";
  sendBtn.disabled = true;
  renderMessages();
  input.focus();
  queueSend(m, current.id);
});

async function loadOlder(btn){
  if(!current || !olderCursor) return;
  const cid = current.id;
  btn.disabled = true; btn.textContent = "Loading…";
  try{
    const data = await request("/api/messages/conversations/" + encodeURIComponent(cid) +
      "/messages?limit=50&before=" + encodeURIComponent(olderCursor));
    if(current?.id !== cid) return;
    const rows = (data.messages || []).map(normalizeMessage).filter(x => x.text);
    olderRows = rows.concat(olderRows);
    olderCursor = data.next_before ?? null;
    const keep = thread.scrollHeight - thread.scrollTop;               // stay where the reader was
    const ids = new Set(loadedMessages.map(x => x.id));
    loadedMessages = rows.filter(x => !ids.has(x.id)).concat(loadedMessages);
    renderMessages();
    thread.scrollTop = thread.scrollHeight - keep;
  }catch(error){
    btn.disabled = false; btn.textContent = "Load earlier messages";
    toast(error.message);
  }
}

thread.addEventListener("click", event => {
  const older = event.target.closest("[data-older]");
  if(older){ loadOlder(older); return; }
  const el = event.target.closest("[data-retry]");
  if(!el) return;
  const m = loadedMessages.find(x => x.id === el.dataset.retry && x.status === "failed");
  if(m && current) queueSend(m, current.id);
});
$("authForm").addEventListener("submit", async event => {
  event.preventDefault();

  const email = $("authEmail").value.trim();
  const password = $("authPass").value;
  const name = $("authName").value.trim();

  $("authErr").textContent = "";
  $("authGo").disabled = true;

  try{
    const flow = (async () => {
      if(authMode === "login"){
        await signInWithEmailAndPassword(auth,email,password);
      }else{
        if(!name) throw new Error("Please enter your name.");
        const result = await createUserWithEmailAndPassword(auth,email,password);
        await updateProfile(result.user,{displayName:name});
        try{ await request("/api/profile/create",{method:"POST",body:{name,role:"farmer"}}); }
        catch(e){ /* healed later by /api/profile/me */ }
      }
    })();
    trackAuth(flow);
    await flow;
  }catch(error){
    const messages = {
      "auth/email-already-in-use":"This email already has an account. Log in instead.",
      "auth/invalid-email":"Enter a valid email address.",
      "auth/weak-password":"Use a stronger password with at least 6 characters.",
      "auth/invalid-credential":"Incorrect email or password.",
      "auth/network-request-failed":"Network error. Check your connection."
    };

    $("authErr").textContent =
      messages[error.code] || error.message || "Authentication failed.";
  }finally{
    $("authGo").disabled = false;
  }
});

/* AUTH STATE */
onAuthStateChanged(auth, async currentUser => {
  user = currentUser;
  current = null;
  loadedMessages = [];
  app.classList.remove("show-chat");
  document.body.classList.remove("in-chat");

  if(!user){
    app.style.display = "none";
    $("guest").style.display = "block";
    return;
  }

  $("guest").style.display = "none";
  app.style.display = "grid";
  app.style.visibility = "visible";

  const wanted = new URLSearchParams(location.search).get("userId");
  if(wanted && wanted !== user.uid){
    enterChatShell();
    await openOrCreateFromPost();
    loadConversations();                 // inbox loads in the background
  }else{
    await loadConversations();
    await openOrCreateFromPost();
  }
});

/* ---- UI wiring that was missing: this is why chats never opened ---- */
function showList(){
  current = null;
  loadedMessages = [];
  threadReady = false;
  messagesSeq++;
  app.classList.remove("show-chat");
  document.body.classList.remove("in-chat");
  $("chatView").style.display = "none";
  renderConversationList();
}

listEl.addEventListener("click", event => {
  const item = event.target.closest(".chat-item");
  if(!item) return;
  const conversation = conversations.find(c => c.id === item.dataset.id);
  if(conversation) openConversation(conversation);
});

$("searchChats").addEventListener("input", renderConversationList);
$("backBtn").addEventListener("click", showList);

input.addEventListener("input", () => {
  sendBtn.disabled = !input.value.trim() || !current;
});

function setAuthMode(mode){
  authMode = mode;
  const signup = mode === "signup";
  $("nameField").style.display = signup ? "block" : "none";
  $("authTitle").textContent = signup ? "Create your account" : "Log in to see your messages";
  $("authGo").textContent = signup ? "Create account" : "Log in";
  $("authPass").autocomplete = signup ? "new-password" : "current-password";
  $("authSwitch").textContent = signup ? "Already have an account? Log in" : "Create an account";
  $("authErr").textContent = "";
}
$("authSwitch").addEventListener("click", () => setAuthMode(authMode === "login" ? "signup" : "login"));

setAuthMode("login");

/* ---- keeps the chat the exact height of the visible screen (phone keyboard, browser bars) ---- */
function fitHeight(){
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  app.style.setProperty("--app-h", Math.round(h) + "px");
  if(current) thread.scrollTop = thread.scrollHeight;
}
if(window.visualViewport){
  window.visualViewport.addEventListener("resize", fitHeight);
  window.visualViewport.addEventListener("scroll", fitHeight);
}
window.addEventListener("resize", fitHeight);
window.addEventListener("orientationchange", fitHeight);
fitHeight();

/* ---- new messages show up on their own (no realtime socket, so check every few seconds) ---- */
setInterval(() => {
  if(document.hidden || !user) return;
  if(current && !sending) loadMessages(current.id, true);
  else if(!current) loadConversations(true);       // the list is hidden while a chat is open: skip its refresh
}, 10000);
document.addEventListener("visibilitychange", () => {
  if(!document.hidden && user){
    if(current) loadMessages(current.id, true);
    loadConversations(true);
  }
});
