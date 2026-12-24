const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const Database = require("better-sqlite3");
const path = require("path");
const crypto = require("crypto");

const app = express();
app.set("trust proxy", 1);

const PORT = process.env.PORT || 10000;
const db = new Database(process.env.DB_FILE || "twitora.db");

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

if (!process.env.SESSION_SECRET) {
  console.error("SESSION_SECRET در تنظیمات سرور تعریف نشده است.");
  process.exit(1);
}

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS likes (
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  PRIMARY KEY(user_id, post_id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(post_id) REFERENCES posts(id)
);

CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL,
  followed_id INTEGER NOT NULL,
  PRIMARY KEY(follower_id, followed_id),
  CHECK(follower_id != followed_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  reporter_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  details TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(post_id) REFERENCES posts(id),
  FOREIGN KEY(reporter_id) REFERENCES users(id),
  UNIQUE(post_id, reporter_id)
);
`);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));

app.use(session({
  name: "twitora.sid",
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: "auto",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

app.use(express.static(__dirname));

const clean = (s, max) => String(s || "").trim().slice(0, max);

const currentUser = req => req.session.userId
  ? db.prepare(
      "SELECT id,name,username FROM users WHERE id=?"
    ).get(req.session.userId)
  : null;

function saveSession(req, res, data) {
  req.session.save(err => {
    if (err) {
      console.error("Session save error:", err);
      return res.status(500).json({ error: "ذخیره نشست ناموفق بود." });
    }
    res.json(data);
  });
}

function requireUser(req, res, next) {
  if (!currentUser(req)) {
    return res.status(401).json({ error: "ابتدا وارد حساب شو." });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (req.session.isAdmin !== true) {
    return res.status(401).json({ error: "ابتدا وارد پنل مدیریت شو." });
  }
  next();
}

// محدودیت تلاش ورود مدیر
const adminAttempts = new Map();

function adminRateLimit(req, res, next) {
  const key = req.ip || "unknown";
  const now = Date.now();
  const entry = adminAttempts.get(key) || { count: 0, start: now };

  if (now - entry.start > 15 * 60 * 1000) {
    entry.count = 0;
    entry.start = now;
  }

  if (entry.count >= 5) {
    return res.status(429).json({
      error: "تعداد تلاش‌ها زیاد است. ۱۵ دقیقه بعد دوباره امتحان کن."
    });
  }

  entry.count++;
  adminAttempts.set(key, entry);
  next();
}

// مقایسه امن رمز مدیریت
function passwordMatches(input, saved) {
  const a = Buffer.from(String(input || ""));
  const b = Buffer.from(String(saved || ""));

  if (a.length !== b.length || !b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// حساب کاربری
app.get("/api/me", (req, res) => {
  res.json({ user: currentUser(req) });
});

app.post("/api/register", (req, res) => {
  const name = clean(req.body.name, 40);
  const username = clean(req.body.username, 20)
    .toLowerCase()
    .replace(/^@/, "");

  if (name.length < 2) {
    return res.status(400).json({
      error: "نام باید حداقل ۲ حرف باشد."
    });
  }

  if (!/^[a-z0-9_]{3,20}$/.test(username)) {
    return res.status(400).json({
      error: "نام کاربری باید ۳ تا ۲۰ حرف انگلیسی، عدد یا _ باشد."
    });
  }

  try {
    const result = db.prepare(
      "INSERT INTO users(name,username) VALUES(?,?)"
    ).run(name, username);

    req.session.userId = Number(result.lastInsertRowid);

    saveSession(req, res, { user: currentUser(req) });
  } catch {
    res.status(409).json({
      error: "این نام کاربری قبلاً ثبت شده است."
    });
  }
});

app.post("/api/login", (req, res) => {
  const name = clean(req.body.name, 40);
  const username = clean(req.body.username, 20)
    .toLowerCase()
    .replace(/^@/, "");

  const user = db.prepare(
    "SELECT id,name,username FROM users WHERE name=? AND username=?"
  ).get(name, username);

  if (!user) {
    return res.status(401).json({
      error: "حسابی با این نام و نام کاربری پیدا نشد."
    });
  }

  req.session.userId = user.id;
  saveSession(req, res, { user });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy(err => {
    if (err) {
      return res.status(500).json({ error: "خروج ناموفق بود." });
    }

    res.clearCookie("twitora.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: "auto"
    });

    res.json({ ok: true });
  });
});

// دریافت توییت‌ها
app.get("/api/posts", (req, res) => {
  const me = currentUser(req);

  const posts = db.prepare(`
    SELECT
      p.id,
      p.body,
      p.created_at,
      u.id AS user_id,
      u.name,
      u.username,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS likes,
      EXISTS(
        SELECT 1 FROM likes l
        WHERE l.post_id=p.id AND l.user_id=?
      ) AS liked,
      EXISTS(
        SELECT 1 FROM follows f
        WHERE f.follower_id=? AND f.followed_id=u.id
      ) AS following
    FROM posts p
    JOIN users u ON u.id=p.user_id
    ORDER BY p.id DESC
    LIMIT 100
  `).all(me?.id || 0, me?.id || 0);

  res.json({ posts });
});

// انتشار توییت
app.post("/api/posts", requireUser, (req, res) => {
  const me = currentUser(req);
  const body = clean(req.body.body, 280);

  if (!body) {
    return res.status(400).json({ error: "متن پست خالی است." });
  }

  const result = db.prepare(
    "INSERT INTO posts(user_id,body) VALUES(?,?)"
  ).run(me.id, body);

  res.json({ id: Number(result.lastInsertRowid) });
});

// لایک
app.post("/api/posts/:id/like", requireUser, (req, res) => {
  const me = currentUser(req);
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "شناسه توییت نامعتبر است." });
  }

  const exists = db.prepare(
    "SELECT 1 FROM likes WHERE user_id=? AND post_id=?"
  ).get(me.id, id);

  if (exists) {
    db.prepare(
      "DELETE FROM likes WHERE user_id=? AND post_id=?"
    ).run(me.id, id);
  } else {
    const post = db.prepare(
      "SELECT id FROM posts WHERE id=?"
    ).get(id);

    if (!post) {
      return res.status(404).json({ error: "توییت پیدا نشد." });
    }

    db.prepare(
      "INSERT OR IGNORE INTO likes(user_id,post_id) VALUES(?,?)"
    ).run(me.id, id);
  }

  res.json({ liked: !exists });
});

// دنبال کردن
app.post("/api/users/:id/follow", requireUser, (req, res) => {
  const me = currentUser(req);
  const target = Number(req.params.id);

  if (!Number.isSafeInteger(target) || target < 1) {
    return res.status(400).json({ error: "شناسه کاربر نامعتبر است." });
  }

  if (target === me.id) {
    return res.status(400).json({
      error: "نمی‌توانی خودت را دنبال کنی."
    });
  }

  const exists = db.prepare(
    "SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?"
  ).get(me.id, target);

  if (exists) {
    db.prepare(
      "DELETE FROM follows WHERE follower_id=? AND followed_id=?"
    ).run(me.id, target);
  } else {
    db.prepare(
      "INSERT OR IGNORE INTO follows(follower_id,followed_id) VALUES(?,?)"
    ).run(me.id, target);
  }

  res.json({ following: !exists });
});

// گزارش توییت
const reportReasons = [
  "spam",
  "harassment",
  "hate",
  "misinformation",
  "other"
];

app.post("/api/posts/:id/report", requireUser, (req, res) => {
  const me = currentUser(req);
  const postId = Number(req.params.id);
  const reason = clean(req.body.reason, 30);
  const details = clean(req.body.details, 500);

  if (!Number.isSafeInteger(postId) || postId < 1) {
    return res.status(400).json({ error: "شناسه توییت نامعتبر است." });
  }

  if (!reportReasons.includes(reason)) {
    return res.status(400).json({ error: "دلیل گزارش معتبر نیست." });
  }

  const post = db.prepare(
    "SELECT id,user_id FROM posts WHERE id=?"
  ).get(postId);

  if (!post) {
    return res.status(404).json({ error: "این توییت وجود ندارد." });
  }

  if (post.user_id === me.id) {
    return res.status(400).json({
      error: "نمی‌توانی توییت خودت را گزارش کنی."
    });
  }

  try {
    db.prepare(`
      INSERT INTO reports(post_id,reporter_id,reason,details)
      VALUES(?,?,?,?)
    `).run(postId, me.id, reason, details);

    res.json({ ok: true, message: "گزارش با موفقیت ثبت شد." });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({
        error: "این توییت را قبلاً گزارش کرده‌ای."
      });
    }

    console.error(err);
    res.status(500).json({ error: "ثبت گزارش ناموفق بود." });
  }
});

// حذف توییت توسط صاحب آن
app.delete("/api/posts/:id", requireUser, (req, res) => {
  const me = currentUser(req);
  const id = Number(req.params.id);

  const remove = db.transaction(() => {
    const post = db.prepare(
      "SELECT id FROM posts WHERE id=? AND user_id=?"
    ).get(id, me.id);

    if (!post) return false;

    db.prepare("DELETE FROM reports WHERE post_id=?").run(id);
    db.prepare("DELETE FROM likes WHERE post_id=?").run(id);
    db.prepare("DELETE FROM posts WHERE id=?").run(id);

    return true;
  });

  res.json({ deleted: remove() });
});

// وضعیت ورود مدیر
app.get("/api/admin/me", (req, res) => {
  res.json({ isAdmin: req.session.isAdmin === true });
});

// ورود مدیر
app.post("/api/admin/login", adminRateLimit, (req, res) => {
  const savedPassword = process.env.ADMIN_PASSWORD;

  if (!savedPassword) {
    return res.status(503).json({
      error: "رمز مدیریت در تنظیمات سرور تعریف نشده است."
    });
  }

  if (!passwordMatches(req.body.password, savedPassword)) {
    return res.status(401).json({ error: "رمز مدیریت اشتباه است." });
  }

  req.session.isAdmin = true;
  saveSession(req, res, { ok: true });
});

// خروج مدیر
app.post("/api/admin/logout", requireAdmin, (req, res) => {
  delete req.session.isAdmin;

  req.session.save(err => {
    if (err) {
      return res.status(500).json({ error: "خروج ناموفق بود." });
    }
    res.json({ ok: true });
  });
});

// دریافت گزارش‌ها
app.get("/api/admin/reports", requireAdmin, (req, res) => {
  const status = clean(req.query.status, 20);

  if (!["all", "pending", "reviewed", "dismissed"].includes(status)) {
    return res.status(400).json({ error: "وضعیت نامعتبر است." });
  }

  let where = "";
  if (status !== "all") where = "WHERE r.status=?";

  const reports = db.prepare(`
    SELECT
      r.id AS report_id,
      r.post_id,
      r.reason,
      r.details,
      r.status,
      r.created_at AS reported_at,
      reporter.name AS reporter_name,
      reporter.username AS reporter_username,
      p.body AS post_body,
      p.created_at AS post_created_at,
      author.name AS author_name,
      author.username AS author_username
    FROM reports r
    JOIN users reporter ON reporter.id=r.reporter_id
    JOIN posts p ON p.id=r.post_id
    JOIN users author ON author.id=p.user_id
    ${where}
    ORDER BY
      CASE WHEN r.status='pending' THEN 0 ELSE 1 END,
      r.id DESC
    LIMIT 200
  `).all(...(status === "all" ? [] : [status]));

  const pending = db.prepare(
    "SELECT COUNT(*) AS count FROM reports WHERE status='pending'"
  ).get().count;

  res.json({ reports, pending });
});

// تغییر وضعیت گزارش
app.patch("/api/admin/reports/:id", requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const status = clean(req.body.status, 20);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "شناسه گزارش نامعتبر است." });
  }

  if (!["reviewed", "dismissed"].includes(status)) {
    return res.status(400).json({ error: "وضعیت نامعتبر است." });
  }

  const result = db.prepare(
    "UPDATE reports SET status=? WHERE id=?"
  ).run(status, id);

  if (!result.changes) {
    return res.status(404).json({ error: "گزارش پیدا نشد." });
  }

  res.json({ ok: true });
});

// حذف توییت از پنل مدیریت
app.delete("/api/admin/posts/:id", requireAdmin, (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ error: "شناسه توییت نامعتبر است." });
  }

  const remove = db.transaction(() => {
    const post = db.prepare(
      "SELECT id FROM posts WHERE id=?"
    ).get(id);

    if (!post) return false;

    db.prepare("DELETE FROM reports WHERE post_id=?").run(id);
    db.prepare("DELETE FROM likes WHERE post_id=?").run(id);
    db.prepare("DELETE FROM posts WHERE id=?").run(id);

    return true;
  });

  const deleted = remove();

  if (!deleted) {
    return res.status(404).json({ error: "توییت پیدا نشد." });
  }

  res.json({ deleted: true });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`Twitora running on ${PORT}`);
});