const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const db = new Database(process.env.DB_FILE || "twitora.db");
const PORT = process.env.PORT || 10000;

db.pragma("journal_mode = WAL");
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
`);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(session({
  name: "twitora.sid",
  secret: process.env.SESSION_SECRET || "change-this-secret-before-deploying",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));
app.use(express.static(__dirname));

const clean = (s, max) => String(s || "").trim().slice(0, max);
const currentUser = req => req.session.userId
  ? db.prepare("SELECT id,name,username FROM users WHERE id=?").get(req.session.userId)
  : null;

app.get("/api/me", (req, res) => res.json({ user: currentUser(req) }));

app.post("/api/register", (req, res) => {
  const name = clean(req.body.name, 40);
  const username = clean(req.body.username, 20).toLowerCase().replace(/^@/, "");
  if (name.length < 2) return res.status(400).json({ error: "نام باید حداقل ۲ حرف باشد." });
  if (!/^[a-z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: "نام کاربری باید ۳ تا ۲۰ حرف انگلیسی، عدد یا _ باشد." });
  try {
    const result = db.prepare("INSERT INTO users(name,username) VALUES(?,?)").run(name, username);
    req.session.userId = Number(result.lastInsertRowid);
    res.json({ user: currentUser(req) });
  } catch {
    res.status(409).json({ error: "این نام کاربری قبلاً ثبت شده است." });
  }
});

app.post("/api/login", (req, res) => {
  const name = clean(req.body.name, 40);
  const username = clean(req.body.username, 20).toLowerCase().replace(/^@/, "");
  const user = db.prepare("SELECT id,name,username FROM users WHERE name=? AND username=?").get(name, username);
  if (!user) return res.status(401).json({ error: "حسابی با این نام و نام کاربری پیدا نشد." });
  req.session.userId = user.id;
  res.json({ user });
});

app.post("/api/logout", (req, res) => req.session.destroy(() => res.json({ ok: true })));

app.get("/api/posts", (req, res) => {
  const me = currentUser(req);
  const posts = db.prepare(`
    SELECT p.id,p.body,p.created_at,u.id AS user_id,u.name,u.username,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS likes,
      EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=?) AS liked,
      EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.followed_id=u.id) AS following
    FROM posts p JOIN users u ON u.id=p.user_id
    ORDER BY p.id DESC LIMIT 100
  `).all(me?.id || 0, me?.id || 0);
  res.json({ posts });
});

app.post("/api/posts", (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: "اول وارد حساب شو." });
  const body = clean(req.body.body, 280);
  if (!body) return res.status(400).json({ error: "متن پست خالی است." });
  const result = db.prepare("INSERT INTO posts(user_id,body) VALUES(?,?)").run(me.id, body);
  res.json({ id: Number(result.lastInsertRowid) });
});

app.post("/api/posts/:id/like", (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: "برای پسندیدن وارد شو." });
  const id = Number(req.params.id);
  const exists = db.prepare("SELECT 1 FROM likes WHERE user_id=? AND post_id=?").get(me.id, id);
  if (exists) db.prepare("DELETE FROM likes WHERE user_id=? AND post_id=?").run(me.id, id);
  else db.prepare("INSERT OR IGNORE INTO likes(user_id,post_id) VALUES(?,?)").run(me.id, id);
  res.json({ liked: !exists });
});

app.post("/api/users/:id/follow", (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: "اول وارد حساب شو." });
  const target = Number(req.params.id);
  if (target === me.id) return res.status(400).json({ error: "نمی‌توانی خودت را دنبال کنی." });
  const exists = db.prepare("SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?").get(me.id, target);
  if (exists) db.prepare("DELETE FROM follows WHERE follower_id=? AND followed_id=?").run(me.id, target);
  else db.prepare("INSERT OR IGNORE INTO follows(follower_id,followed_id) VALUES(?,?)").run(me.id, target);
  res.json({ following: !exists });
});

app.delete("/api/posts/:id", (req, res) => {
  const me = currentUser(req);
  if (!me) return res.status(401).json({ error: "اول وارد حساب شو." });
  const result = db.prepare("DELETE FROM posts WHERE id=? AND user_id=?").run(Number(req.params.id), me.id);
  db.prepare("DELETE FROM likes WHERE post_id=?").run(Number(req.params.id));
  res.json({ deleted: result.changes > 0 });
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "index.html")));
app.listen(PORT, () => console.log(`Twitora running on ${PORT}`));
