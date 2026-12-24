let mode = "login";
let me = null;
let isAdmin = false;

const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || "خطایی رخ داد.");
  }

  return data;
}

function setMode(next) {
  mode = next;

  document.querySelectorAll(".tab").forEach(b =>
    b.classList.toggle("active", b.dataset.tab === mode)
  );

  $("authSubmit").textContent =
    mode === "login" ? "ورود به تویتورا" : "ساخت حساب";

  $("authError").textContent = "";
}

document.querySelectorAll(".tab").forEach(b =>
  b.addEventListener("click", () => setMode(b.dataset.tab))
);

// ورود و ثبت‌نام
$("authForm").addEventListener("submit", async e => {
  e.preventDefault();
  $("authError").textContent = "";

  try {
    const data = await api(
      mode === "login" ? "/api/login" : "/api/register",
      {
        method: "POST",
        body: JSON.stringify({
          name: $("name").value,
          username: $("username").value
        })
      }
    );

    me = data.user;
    renderAuth();
    await loadFeed();
  } catch (err) {
    $("authError").textContent = err.message;
  }
});

function renderAuth() {
  $("auth").classList.toggle("hidden", !!me);
  $("composer").classList.toggle("hidden", !me);
  $("logoutBtn").classList.toggle("hidden", !me);

  $("profileBox").textContent = me
    ? `${me.name} · @${me.username}`
    : "برای شروع وارد شو.";

  updateAdminButton();
}

$("logoutBtn").onclick = async () => {
  try {
    await api("/api/logout", { method: "POST" });
    me = null;
    renderAuth();
    await loadFeed();
  } catch (err) {
    alert(err.message);
  }
};

// شمارنده متن
$("postBody").addEventListener("input", () => {
  $("counter").textContent =
    `${$("postBody").value.length} / ۲۸۰`;
});

// انتشار توییت
$("postForm").addEventListener("submit", async e => {
  e.preventDefault();

  try {
    await api("/api/posts", {
      method: "POST",
      body: JSON.stringify({
        body: $("postBody").value
      })
    });

    $("postBody").value = "";
    $("counter").textContent = "۰ / ۲۸۰";

    await loadFeed();
  } catch (err) {
    alert(err.message);
  }
});

// امن‌سازی متن HTML
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[c]);
}

// نمایش توییت
function postHTML(p) {
  const own = me && me.id === p.user_id;

  return `
    <article class="card post">
      <div class="post-top">
        <div class="userline">
          <div class="avatar">${esc(p.name.slice(0, 1))}</div>

          <div>
            <strong>${esc(p.name)}</strong>
            <div class="username">@${esc(p.username)}</div>
          </div>
        </div>

        <span class="date">
          ${new Date(p.created_at + "Z").toLocaleString("fa-IR")}
        </span>
      </div>

      <div class="post-body">${esc(p.body)}</div>

      <div class="post-actions">

        <button class="action ${p.liked ? "on" : ""}"
          data-like="${p.id}">
          ♥ ${p.likes}
        </button>

        ${me && !own ? `
          <button class="action" data-follow="${p.user_id}">
            ${p.following ? "دنبال می‌کنی" : "دنبال کردن"}
          </button>

          <button class="action report-btn" data-report="${p.id}">
            ⚑ گزارش
          </button>
        ` : ""}

        ${own ? `
          <button class="action" data-delete="${p.id}">
            حذف
          </button>
        ` : ""}

      </div>
    </article>
  `;
}

// بارگذاری فید
async function loadFeed() {
  try {
    const { posts } = await api("/api/posts");

    $("feed").innerHTML = posts.length
      ? posts.map(postHTML).join("")
      : '<div class="card empty">هنوز توییتی منتشر نشده؛ اولین نفر باش! ✨</div>';

  } catch {
    $("feed").innerHTML =
      '<div class="card empty">بارگذاری نوشته‌ها ناموفق بود.</div>';
  }
}

// گزارش توییت
async function reportPost(id) {
  const choice = prompt(
    "دلیل گزارش را انتخاب کن:\n\n" +
    "1 - هرزنامه و تبلیغات\n" +
    "2 - آزار و اذیت\n" +
    "3 - نفرت‌پراکنی\n" +
    "4 - اطلاعات گمراه‌کننده\n" +
    "5 - سایر موارد"
  );

  if (choice === null) return;

  const reasons = {
    "1": "spam",
    "2": "harassment",
    "3": "hate",
    "4": "misinformation",
    "5": "other"
  };

  const reason = reasons[choice.trim()];

  if (!reason) {
    alert("شماره انتخاب‌شده معتبر نیست.");
    return;
  }

  const details = prompt("توضیحات تکمیلی (اختیاری):") || "";

  try {
    const data = await api(`/api/posts/${id}/report`, {
      method: "POST",
      body: JSON.stringify({ reason, details })
    });

    alert(data.message || "گزارش ثبت شد.");
  } catch (err) {
    alert(err.message);
  }
}

// عملیات توییت‌ها
$("feed").addEventListener("click", async e => {
  const like = e.target.closest("[data-like]");
  const follow = e.target.closest("[data-follow]");
  const del = e.target.closest("[data-delete]");
  const report = e.target.closest("[data-report]");

  try {
    if (like) {
      await api(`/api/posts/${like.dataset.like}/like`, {
        method: "POST"
      });
    }

    if (follow) {
      await api(`/api/users/${follow.dataset.follow}/follow`, {
        method: "POST"
      });
    }

    if (del && confirm("این توییت حذف شود؟")) {
      await api(`/api/posts/${del.dataset.delete}`, {
        method: "DELETE"
      });
    }

    if (report) {
      await reportPost(report.dataset.report);
    }

    if (like || follow || del) {
      await loadFeed();
    }
  } catch (err) {
    alert(err.message);
  }
});

$("refreshBtn").onclick = loadFeed;

// تغییر پوسته
$("themeBtn").onclick = () => {
  document.body.classList.toggle("dark");

  localStorage.setItem(
    "twitora-theme",
    document.body.classList.contains("dark") ? "dark" : "light"
  );
};

if (localStorage.getItem("twitora-theme") === "dark") {
  document.body.classList.add("dark");
}

// ============================
// پنل مدیریت
// ============================

// استایل پنل
const adminStyle = document.createElement("style");

adminStyle.textContent = `
.admin-open-btn {
  margin: 10px 0;
  padding: 10px 15px;
  border: 0;
  border-radius: 12px;
  background: #222;
  color: white;
  cursor: pointer;
}

.admin-overlay {
  position: fixed;
  inset: 0;
  z-index: 99999;
  background: rgba(0,0,0,.7);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
}

.admin-box {
  width: 100%;
  max-width: 650px;
  max-height: 90vh;
  overflow-y: auto;
  background: var(--card, white);
  color: var(--text, #222);
  border-radius: 18px;
  padding: 18px;
  direction: rtl;
}

.admin-box input,
.admin-box select {
  width: 100%;
  padding: 12px;
  margin: 8px 0;
  border: 1px solid #ccc;
  border-radius: 10px;
  box-sizing: border-box;
}

.admin-box button {
  padding: 9px 13px;
  border: 0;
  border-radius: 9px;
  cursor: pointer;
  margin: 4px;
}

.admin-primary {
  background: #222;
  color: white;
}

.admin-danger {
  background: #c62828;
  color: white;
}

.admin-card {
  border: 1px solid #ddd;
  border-radius: 13px;
  padding: 13px;
  margin: 12px 0;
  overflow-wrap: anywhere;
}

.admin-muted {
  opacity: .7;
  font-size: 13px;
}

.admin-close {
  float: left;
}

.admin-badge {
  display: inline-block;
  padding: 4px 8px;
  border-radius: 8px;
  background: #eee;
  color: #222;
  font-size: 12px;
}
`;

document.head.appendChild(adminStyle);

// دکمه مدیریت
const adminButton = document.createElement("button");

adminButton.className = "admin-open-btn";
adminButton.textContent = "⚙️ پنل مدیریت";
adminButton.hidden = true;

document.body.appendChild(adminButton);

function updateAdminButton() {
  adminButton.hidden = !isAdmin;
}

adminButton.onclick = openAdminPanel;

// پنجره مدیریت
const adminOverlay = document.createElement("div");

adminOverlay.className = "admin-overlay";
adminOverlay.hidden = true;

document.body.appendChild(adminOverlay);

function closeAdminPanel() {
  adminOverlay.hidden = true;
}

async function openAdminPanel() {
  adminOverlay.hidden = false;

  adminOverlay.innerHTML = `
    <div class="admin-box">
      <button class="admin-close" id="adminClose">✕ بستن</button>
      <h2>پنل مدیریت تویتورا</h2>

      <div id="adminContent">در حال بارگذاری...</div>
    </div>
  `;

  $("adminClose").onclick = closeAdminPanel;

  await loadAdminReports();
}

async function adminLogin() {
  const password = $("adminPassword").value;

  try {
    await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password })
    });

    isAdmin = true;
    updateAdminButton();
    await openAdminPanel();

  } catch (err) {
    $("adminError").textContent = err.message;
  }
}

// نمایش گزارش‌ها
async function loadAdminReports(status = "pending") {
  const content = $("adminContent");

  if (!content) return;

  content.innerHTML = "در حال دریافت گزارش‌ها...";

  try {
    const data = await api(
      `/api/admin/reports?status=${encodeURIComponent(status)}`
    );

    content.innerHTML = `
      <div>
        <h3>گزارش‌ها</h3>

        <p>
          گزارش‌های در انتظار بررسی:
          <strong>${data.pending}</strong>
        </p>

        <select id="reportFilter">
          <option value="pending" ${status === "pending" ? "selected" : ""}>
            در انتظار بررسی
          </option>

          <option value="reviewed" ${status === "reviewed" ? "selected" : ""}>
            بررسی‌شده
          </option>

          <option value="dismissed" ${status === "dismissed" ? "selected" : ""}>
            ردشده
          </option>

          <option value="all" ${status === "all" ? "selected" : ""}>
            همه گزارش‌ها
          </option>
        </select>

        <button class="admin-primary" id="adminRefresh">
          بروزرسانی
        </button>

        <button class="admin-danger" id="adminLogout">
          خروج مدیر
        </button>
      </div>

      <div id="reportList"></div>
    `;

    $("reportFilter").onchange = e => loadAdminReports(e.target.value);

    $("adminRefresh").onclick = () =>
      loadAdminReports($("reportFilter").value);

    $("adminLogout").onclick = adminLogout;

    const list = $("reportList");

    if (!data.reports.length) {
      list.innerHTML = "<p>گزارشی برای نمایش وجود ندارد.</p>";
      return;
    }

    const reasonNames = {
      spam: "هرزنامه و تبلیغات",
      harassment: "آزار و اذیت",
      hate: "نفرت‌پراکنی",
      misinformation: "اطلاعات گمراه‌کننده",
      other: "سایر موارد"
    };

    list.innerHTML = data.reports.map(r => `
      <div class="admin-card">
        <div>
          <strong>گزارش شماره ${r.report_id}</strong>
          <span class="admin-badge">${esc(r.status)}</span>
        </div>

        <p>
          <strong>نویسنده توییت:</strong>
          ${esc(r.author_name)} (@${esc(r.author_username)})
        </p>

        <p>
          <strong>گزارش‌دهنده:</strong>
          ${esc(r.reporter_name)} (@${esc(r.reporter_username)})
        </p>

        <p>
          <strong>متن توییت:</strong><br>
          ${esc(r.post_body)}
        </p>

        <p>
          <strong>دلیل:</strong>
          ${esc(reasonNames[r.reason] || r.reason)}
        </p>

        <p>
          <strong>توضیحات:</strong>
          ${esc(r.details || "بدون توضیحات")}
        </p>

        <p class="admin-muted">
          تاریخ گزارش: ${esc(r.reported_at)}
        </p>

        <button class="admin-primary"
          data-review="${r.report_id}">
          بررسی‌شده
        </button>

        <button class="admin-primary"
          data-dismiss="${r.report_id}">
          رد گزارش
        </button>

        <button class="admin-danger"
          data-admin-delete="${r.post_id}">
          حذف توییت
        </button>
      </div>
    `).join("");

    list.onclick = async e => {
      const review = e.target.closest("[data-review]");
      const dismiss = e.target.closest("[data-dismiss]");
      const del = e.target.closest("[data-admin-delete]");

      try {
        if (review) {
          await api(`/api/admin/reports/${review.dataset.review}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "reviewed" })
          });
        }

        if (dismiss) {
          await api(`/api/admin/reports/${dismiss.dataset.dismiss}`, {
            method: "PATCH",
            body: JSON.stringify({ status: "dismissed" })
          });
        }

        if (del && confirm("این توییت برای همیشه حذف شود؟")) {
          await api(`/api/admin/posts/${del.dataset.adminDelete}`, {
            method: "DELETE"
          });

          await loadFeed();
        }

        if (review || dismiss || del) {
          await loadAdminReports($("reportFilter").value);
        }
      } catch (err) {
        alert(err.message);
      }
    };

  } catch (err) {
    if (err.message.includes("وارد پنل")) {
      isAdmin = false;
      updateAdminButton();
      showAdminLogin();
      return;
    }

    content.textContent = err.message;
  }
}

// خروج مدیر
async function adminLogout() {
  try {
    await api("/api/admin/logout", { method: "POST" });

    isAdmin = false;
    updateAdminButton();
    closeAdminPanel();

    alert("از پنل مدیریت خارج شدی.");
  } catch (err) {
    alert(err.message);
  }
}

// فرم ورود مدیریت
function showAdminLogin() {
  adminOverlay.hidden = false;

  adminOverlay.innerHTML = `
    <div class="admin-box">
      <button class="admin-close" id="adminClose">✕ بستن</button>

      <h2>ورود مدیر تویتورا</h2>

      <input
        id="adminPassword"
        type="password"
        placeholder="رمز مدیریت"
        autocomplete="current-password"
      >

      <button class="admin-primary" id="adminLoginBtn">
        ورود به پنل
      </button>

      <p id="adminError" style="color:#d32f2f"></p>
    </div>
  `;

  $("adminClose").onclick = closeAdminPanel;
  $("adminLoginBtn").onclick = adminLogin;

  $("adminPassword").addEventListener("keydown", e => {
    if (e.key === "Enter") adminLogin();
  });
}

// بررسی وضعیت ورود مدیر پس از بارگذاری
async function checkAdmin() {
  try {
    const data = await api("/api/admin/me");
    isAdmin = data.isAdmin === true;
  } catch {
    isAdmin = false;
  }

  updateAdminButton();
}

// راه‌اندازی
(async () => {
  try {
    me = (await api("/api/me")).user;
  } catch {
    me = null;
  }

  renderAuth();
  await checkAdmin();
  await loadFeed();
})();