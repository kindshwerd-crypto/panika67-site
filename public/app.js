const $ = (selector) => document.querySelector(selector);
const toastEl = $("#toast");
let currentUser = null;
let selectedSupportThreadId = null;

function toast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toastEl.classList.remove("show"), 3000);
}
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  })[ch]);
}
function dateLabel(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ru-RU", { day:"numeric", month:"long", year:"numeric" }).format(date);
}
async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Произошла ошибка.");
  return data;
}

async function loadMe() {
  try {
    const data = await api("/api/me");
    currentUser = data.user;
  } catch { currentUser = null; }
  renderAccount();
  $("#commentForm").classList.toggle("hidden", !currentUser);
  $("#commentLogin").classList.toggle("hidden", !!currentUser);
  $("#commentHint").textContent = currentUser
    ? `Ты вошёл как ${currentUser.name}. Напиши сообщение для сообщества.`
    : "Войди через Google, чтобы написать сообщение и присоединиться к обсуждению.";
  $("#adminPanel").classList.toggle("hidden", !currentUser?.isAdmin);
  $("#supportLogin").classList.toggle("hidden", !!currentUser);
  $("#supportArea").classList.toggle("hidden", !currentUser);
  if (currentUser) loadSupportThreads();
}
function renderAccount() {
  const area = $("#accountArea");
  if (!currentUser) {
    area.innerHTML = '<a class="button button-ghost" href="/auth/google">Войти через Google</a>';
    return;
  }
  const avatar = currentUser.avatar
    ? `<img src="${escapeHTML(currentUser.avatar)}" alt="">`
    : `<span class="comment-avatar">${escapeHTML(currentUser.name.slice(0,1))}</span>`;
  area.innerHTML = `<div class="account-chip">${avatar}<span>${escapeHTML(currentUser.name)}</span><button id="logoutButton" type="button">Выйти</button></div>`;
  $("#logoutButton").addEventListener("click", async () => {
    try { await api("/auth/logout", { method:"POST" }); location.reload(); }
    catch (err) { toast(err.message); }
  });
}
async function loadVideos() {
  const grid = $("#videoGrid");
  try {
    const { videos } = await api("/api/videos");
    if (!videos.length) {
      grid.innerHTML = '<div class="empty-state">Пока не удалось найти опубликованные ролики.</div>';
      return;
    }
    grid.innerHTML = videos.slice(0,5).map((video, index) => `
      <article class="video-card">
        <a class="video-open" href="${escapeHTML(video.url)}" target="_blank" rel="noopener">
          <div class="video-thumb"><img src="${escapeHTML(video.thumbnail)}" alt="" loading="lazy"><span class="play-icon">▶</span></div>
          <div class="video-info"><h3>${escapeHTML(video.title)}</h3><small>${index === 0 ? "ПОСЛЕДНИЙ РОЛИК" : dateLabel(video.published)}</small></div>
        </a>
      </article>`).join("");
  } catch (err) {
    grid.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}<br><br><a class="text-link" href="https://www.youtube.com/channel/UCdeU0T9H4piIuTM7QZ2Mihg" target="_blank" rel="noopener">Открыть YouTube-канал ↗</a></div>`;
  }
}
function attachmentMarkup(file, url) {
  const name = escapeHTML(file.file_name);
  if (String(file.mime_type || "").startsWith("image/")) {
    return `<a class="attachment-image" href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="${name}" loading="lazy"></a>`;
  }
  return `<a class="attachment-file" href="${url}" target="_blank" rel="noopener">📎 ${name}</a>`;
}
function postAttachments(post) {
  const files = Array.isArray(post.attachments) ? post.attachments : [];
  if (!files.length) return "";
  return `<div class="attachment-list">${files.map(file => attachmentMarkup(file, `/api/posts/${post.id}/files/${file.id}`)).join("")}</div>`;
}
function formDataWithFiles(fields, input) {
  const data = new FormData();
  Object.entries(fields).forEach(([key, value]) => data.append(key, value));
  Array.from(input?.files || []).slice(0, 4).forEach(file => data.append("files", file));
  return data;
}

async function loadPosts() {
  const grid = $("#postGrid");
  try {
    const { posts } = await api("/api/posts");
    if (!posts.length) {
      grid.innerHTML = '<div class="empty-state">Публикаций пока нет. Загляни сюда позже!</div>';
      return;
    }
    grid.innerHTML = posts.map(post => `
      <article class="post-card">
        <div class="post-head"><div><h3>${escapeHTML(post.title)}</h3><span class="post-meta">${escapeHTML(post.author_name)} · ${dateLabel(post.created_at)}</span></div>
        ${currentUser?.isAdmin ? `<button class="delete-button" data-delete-post="${post.id}">Удалить</button>` : ""}
        </div>
        <p>${escapeHTML(post.body)}</p>
        ${postAttachments(post)}
      </article>`).join("");
    grid.querySelectorAll("[data-delete-post]").forEach(button => button.addEventListener("click", async () => {
      if (!confirm("Удалить эту публикацию?")) return;
      try { await api(`/api/posts/${button.dataset.deletePost}`, { method:"DELETE" }); toast("Публикация удалена."); loadPosts(); }
      catch (err) { toast(err.message); }
    }));
  } catch (err) { grid.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`; }
}
async function loadComments() {
  const list = $("#commentList");
  try {
    const { comments } = await api("/api/comments");
    $("#commentTotal").textContent = comments.length;
    if (!comments.length) {
      list.innerHTML = '<div class="empty-state">Пока здесь тихо. Будь первым!</div>';
      return;
    }
    list.innerHTML = comments.map(comment => {
      const avatar = comment.author_avatar
        ? `<img src="${escapeHTML(comment.author_avatar)}" alt="">`
        : escapeHTML((comment.author_name || "?").slice(0,1));
      return `<article class="comment-item">
        <div class="comment-avatar">${avatar}</div>
        <div class="comment-content"><div class="comment-top"><strong>${escapeHTML(comment.author_name)}</strong><small>${dateLabel(comment.created_at)}</small></div>
        <p>${escapeHTML(comment.body)}</p></div>
        ${currentUser?.isAdmin ? `<button class="delete-button" data-delete-comment="${comment.id}">Удалить</button>` : ""}
      </article>`;
    }).join("");
    list.querySelectorAll("[data-delete-comment]").forEach(button => button.addEventListener("click", async () => {
      if (!confirm("Удалить комментарий?")) return;
      try { await api(`/api/comments/${button.dataset.deleteComment}`, { method:"DELETE" }); toast("Комментарий удалён."); loadComments(); }
      catch (err) { toast(err.message); }
    }));
  } catch (err) { list.innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`; }
}

$("#commentText").addEventListener("input", event => $("#commentCount").textContent = event.target.value.length);
$("#commentForm").addEventListener("submit", async event => {
  event.preventDefault();
  const body = $("#commentText").value.trim();
  if (!body) return;
  try {
    await api("/api/comments", { method:"POST", body:JSON.stringify({ body }) });
    $("#commentText").value = "";
    $("#commentCount").textContent = "0";
    toast("Комментарий опубликован!");
    loadComments();
  } catch (err) { toast(err.message); }
});
$("#postForm").addEventListener("submit", async event => {
  event.preventDefault();
  const title = $("#postTitle").value.trim();
  const body = $("#postBody").value.trim();
  const data = formDataWithFiles({ title, body }, $("#postFiles"));
  try {
    await api("/api/posts", { method:"POST", body:data });
    $("#postForm").reset();
    toast("Публикация размещена!");
    loadPosts();
  } catch (err) { toast(err.message); }
});

async function loadSupportThreads() {
  try {
    const { threads, isAdmin } = await api("/api/support/threads");
    $("#supportListTitle").textContent = isAdmin ? "Входящие обращения" : "Мои обращения";
    const list = $("#supportThreadList");
    if (!threads.length) {
      list.innerHTML = '<div class="empty-state">Обращений пока нет.</div>';
      return;
    }
    list.innerHTML = threads.map(thread => `
      <button type="button" class="support-thread ${String(thread.id) === String(selectedSupportThreadId) ? "active" : ""}" data-support-thread="${thread.id}">
        <strong>${escapeHTML(thread.subject)}</strong>
        ${isAdmin ? `<small>${escapeHTML(thread.user_name)} · ${escapeHTML(thread.user_email)}</small>` : ""}
        <span>${escapeHTML(thread.last_message || "")}</span>
        <small>${dateLabel(thread.updated_at)}</small>
      </button>`).join("");
    list.querySelectorAll("[data-support-thread]").forEach(button => button.addEventListener("click", () => {
      selectedSupportThreadId = button.dataset.supportThread;
      loadSupportThreads();
      loadSupportMessages();
    }));
  } catch (err) { $("#supportThreadList").innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`; }
}

async function loadSupportMessages() {
  if (!selectedSupportThreadId) return;
  try {
    const { messages } = await api(`/api/support/threads/${selectedSupportThreadId}/messages`);
    const box = $("#supportMessages");
    if (!messages.length) {
      box.innerHTML = '<div class="empty-state">Сообщений пока нет.</div>';
    } else {
      box.innerHTML = messages.map(message => {
        const files = Array.isArray(message.attachments) ? message.attachments : [];
        const attachments = files.map(file => attachmentMarkup(file, `/api/support/files/${file.id}`)).join("");
        return `<article class="support-message ${message.is_mine ? "mine" : ""}">
          <div class="support-message-head"><strong>${escapeHTML(message.sender_name)}</strong><small>${dateLabel(message.created_at)}</small></div>
          ${message.body ? `<p>${escapeHTML(message.body)}</p>` : ""}
          ${attachments ? `<div class="attachment-list">${attachments}</div>` : ""}
        </article>`;
      }).join("");
    }
    $("#supportConversationTitle").textContent = "Переписка";
    $("#supportReplyForm").classList.remove("hidden");
  } catch (err) { $("#supportMessages").innerHTML = `<div class="empty-state">${escapeHTML(err.message)}</div>`; }
}

$("#supportNewForm").addEventListener("submit", async event => {
  event.preventDefault();
  const subject = $("#supportSubject").value.trim();
  const body = $("#supportNewBody").value.trim();
  const data = formDataWithFiles({ subject, body }, $("#supportNewFiles"));
  try {
    const result = await api("/api/support/threads", { method:"POST", body:data });
    $("#supportNewForm").reset();
    selectedSupportThreadId = result.thread.id;
    toast("Обращение отправлено!");
    await loadSupportThreads();
    await loadSupportMessages();
  } catch (err) { toast(err.message); }
});

$("#supportReplyForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!selectedSupportThreadId) return;
  const body = $("#supportReplyBody").value.trim();
  const data = formDataWithFiles({ body }, $("#supportReplyFiles"));
  try {
    await api(`/api/support/threads/${selectedSupportThreadId}/messages`, { method:"POST", body:data });
    $("#supportReplyForm").reset();
    toast("Сообщение отправлено!");
    await loadSupportMessages();
    await loadSupportThreads();
  } catch (err) { toast(err.message); }
});
$("#supportRefresh").addEventListener("click", async () => {
  await loadSupportThreads();
  await loadSupportMessages();
});

$("#year").textContent = new Date().getFullYear();
(async function init() {
  await loadMe();
  await Promise.all([loadVideos(), loadPosts(), loadComments()]);
  const params = new URLSearchParams(location.search);
  if (params.get("auth") === "success") toast("Вход через Google выполнен!");
  if (params.get("auth") === "failed") toast("Не удалось войти через Google.");
  if (params.has("auth")) history.replaceState({}, "", "/");
})();

// Lightweight decorative snowfall. Reduced-motion preference disables it.
(function snowfall() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const canvas = $("#snow"), ctx = canvas.getContext("2d");
  let width, height, flakes = [];
  function resize() {
    width = canvas.width = window.innerWidth * devicePixelRatio;
    height = canvas.height = window.innerHeight * devicePixelRatio;
    canvas.style.width = window.innerWidth + "px";
    canvas.style.height = window.innerHeight + "px";
    flakes = Array.from({length: Math.min(110, Math.floor(window.innerWidth / 9))}, () => ({
      x: Math.random()*width, y: Math.random()*height,
      r: (Math.random()*1.8+.5)*devicePixelRatio,
      speed: (Math.random()*.55+.25)*devicePixelRatio,
      drift: (Math.random()-.5)*.35*devicePixelRatio,
      alpha: Math.random()*.55+.2
    }));
  }
  function draw() {
    ctx.clearRect(0,0,width,height);
    for (const f of flakes) {
      ctx.beginPath(); ctx.arc(f.x,f.y,f.r,0,Math.PI*2);
      ctx.fillStyle = `rgba(220,240,255,${f.alpha})`; ctx.fill();
      f.y += f.speed; f.x += f.drift;
      if (f.y > height+5) { f.y=-5; f.x=Math.random()*width; }
      if (f.x > width+5) f.x=-5;
      if (f.x < -5) f.x=width+5;
    }
    requestAnimationFrame(draw);
  }
  window.addEventListener("resize", resize, {passive:true});
  resize(); draw();
})();
