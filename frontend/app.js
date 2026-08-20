const API_URL = "http://127.0.0.1:8000";

// ---------- DOM refs ----------
const loginScreen = document.getElementById("loginScreen");
const appScreen = document.getElementById("appScreen");
const loginUser = document.getElementById("loginUser");
const loginPass = document.getElementById("loginPass");
const loginBtn = document.getElementById("loginBtn");
const logoutBtn = document.getElementById("logoutBtn");

const chatWindow = document.getElementById("chatWindow");
const userInput = document.getElementById("userInput");
const sendBtn = document.getElementById("sendBtn");
const loadingIndicator = document.getElementById("loadingIndicator");
const newChatBtn = document.getElementById("newChatBtn");
const conversationList = document.getElementById("conversationList");
const chatTitle = document.getElementById("chatTitle");

let currentSessionId = null;

// ---------- AUTH (simple demo auth) ----------
function checkLogin() {
  const loggedIn = localStorage.getItem("loggedIn");
  if (loggedIn === "true") {
    loginScreen.classList.add("hidden");
    appScreen.classList.remove("hidden");
    initApp();
  } else {
    loginScreen.classList.remove("hidden");
    appScreen.classList.add("hidden");
  }
}

loginBtn.addEventListener("click", () => {
  if (!loginUser.value.trim() || !loginPass.value.trim()) {
    alert("Please enter username and password");
    return;
  }
  localStorage.setItem("loggedIn", "true");
  localStorage.setItem("username", loginUser.value.trim());
  checkLogin();
});

logoutBtn.addEventListener("click", () => {
  localStorage.removeItem("loggedIn");
  checkLogin();
});

// ---------- CONVERSATION STORAGE (persists across refresh) ----------
function getAllConversations() {
  return JSON.parse(localStorage.getItem("conversations") || "{}");
}

function saveAllConversations(data) {
  localStorage.setItem("conversations", JSON.stringify(data));
}

function createConversation() {
  const id = "session-" + Date.now();
  const all = getAllConversations();
  all[id] = { title: "New Chat", messages: [] };
  saveAllConversations(all);
  return id;
}

function deleteConversation(id) {
  const all = getAllConversations();
  delete all[id];
  saveAllConversations(all);
  // clear backend memory for this session too
  fetch(`${API_URL}/reset?session_id=${id}`, { method: "POST" }).catch(() => {});
}

function renderConversationList() {
  const all = getAllConversations();
  conversationList.innerHTML = "";
  Object.keys(all).reverse().forEach((id) => {
    const conv = all[id];
    const item = document.createElement("div");
    item.className = "conversation-item" + (id === currentSessionId ? " active" : "");
    item.innerHTML = `<span>${conv.title}</span><span class="delete-btn">✕</span>`;

    item.querySelector("span").addEventListener("click", () => switchConversation(id));
    item.querySelector(".delete-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      deleteConversation(id);
      if (id === currentSessionId) {
        const remaining = Object.keys(getAllConversations());
        if (remaining.length > 0) {
          switchConversation(remaining[remaining.length - 1]);
        } else {
          startNewChat();
        }
      } else {
        renderConversationList();
      }
    });

    conversationList.appendChild(item);
  });
}

function switchConversation(id) {
  currentSessionId = id;
  localStorage.setItem("currentSessionId", id);
  const all = getAllConversations();
  const conv = all[id];
  chatTitle.textContent = conv.title;
  chatWindow.innerHTML = "";
  conv.messages.forEach((m) => addMessage(m.content, m.role, false));
  renderConversationList();
}

function startNewChat() {
  const id = createConversation();
  switchConversation(id);
}

function initApp() {
  const all = getAllConversations();
  const savedId = localStorage.getItem("currentSessionId");

  if (savedId && all[savedId]) {
    switchConversation(savedId);
  } else if (Object.keys(all).length > 0) {
    switchConversation(Object.keys(all)[0]);
  } else {
    startNewChat();
  }
}

// ---------- MESSAGE RENDERING (with markdown + code highlighting) ----------
function addMessage(text, role, save = true) {
  const div = document.createElement("div");
  div.className = `message ${role}`;

  if (role === "assistant") {
    div.innerHTML = marked.parse(text || "");
  } else {
    div.textContent = text;
  }

  chatWindow.appendChild(div);
  chatWindow.scrollTop = chatWindow.scrollHeight;

  if (save && currentSessionId) {
    const all = getAllConversations();
    all[currentSessionId].messages.push({ role, content: text });
    // auto-title the conversation from the first user message
    if (role === "user" && all[currentSessionId].messages.filter(m => m.role === "user").length === 1) {
      all[currentSessionId].title = text.slice(0, 30) + (text.length > 30 ? "..." : "");
    }
    saveAllConversations(all);
    renderConversationList();
  }

  return div;
}

function highlightAll(container) {
  container.querySelectorAll("pre code").forEach((block) => {
    hljs.highlightElement(block);
  });
}

// ---------- SEND MESSAGE (SSE streaming) ----------
async function sendMessage() {
  const message = userInput.value.trim();
  if (!message || !currentSessionId) return;

  addMessage(message, "user");
  userInput.value = "";
  sendBtn.disabled = true;
  loadingIndicator.classList.remove("hidden");

  const assistantBubble = document.createElement("div");
  assistantBubble.className = "message assistant";
  chatWindow.appendChild(assistantBubble);
  chatWindow.scrollTop = chatWindow.scrollHeight;

  let fullReply = "";

  try {
    const response = await fetch(`${API_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, session_id: currentSessionId }),
    });

    if (!response.ok || !response.body) {
      throw new Error("Server error: " + response.status);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n\n");
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith("data: ")) continue;
        const data = JSON.parse(line.slice(6));

        if (data.token) {
          fullReply += data.token;
          assistantBubble.innerHTML = marked.parse(fullReply);
          highlightAll(assistantBubble);
          chatWindow.scrollTop = chatWindow.scrollHeight;
        } else if (data.error) {
          assistantBubble.classList.add("error");
          assistantBubble.textContent = "Error: " + data.error;
        }
      }
    }

    // save final assistant message to conversation history
    if (fullReply) {
      const all = getAllConversations();
      all[currentSessionId].messages.push({ role: "assistant", content: fullReply });
      saveAllConversations(all);
    }
  } catch (err) {
    assistantBubble.classList.add("error");
    assistantBubble.textContent = "Something went wrong. Please try again.";
    console.error(err);
  } finally {
    sendBtn.disabled = false;
    loadingIndicator.classList.add("hidden");
    userInput.focus();
  }
}

sendBtn.addEventListener("click", sendMessage);
userInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendMessage();
});

newChatBtn.addEventListener("click", startNewChat);

// ---------- INIT ----------
checkLogin();