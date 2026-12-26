const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const helmet = require("helmet");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 10000;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error("Set SESSION_SECRET to a random secret of at least 32 characters.");
  process.exit(1);
}
const db = new Database(process.env.DB_FILE || path.join(__dirname, "twitora.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,username TEXT NOT NULL UNIQUE COLLATE NOCASE,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,body TEXT NOT NULL DEFAULT '',image_url TEXT,reply_to INTEGER,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(reply_to) REFERENCES posts(id));
CREATE TABLE IF NOT EXISTS likes(user_id INTEGER NOT NULL,post_id INTEGER NOT NULL,PRIMARY KEY(user_id,post_id),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS follows(follower_id INTEGER NOT NULL,followed_id INTEGER NOT NULL,PRIMARY KEY(follower_id,followed_id),CHECK(follower_id<>followed_id),FOREIGN KEY(follower_id) REFERENCES users(id) ON DELETE CASCADE,FOREIGN KEY(followed_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS bookmarks(user_id INTEGER NOT NULL,post_id INTEGER NOT NULL,PRIMARY KEY(user_id,post_id),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS reposts(user_id INTEGER NOT NULL,post_id INTEGER NOT NULL,PRIMARY KEY(user_id,post_id),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY AUTOINCREMENT,post_id INTEGER NOT NULL,reporter_id INTEGER NOT NULL,reason TEXT NOT NULL,details TEXT DEFAULT '',status TEXT NOT NULL DEFAULT 'open',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,UNIQUE(post_id,reporter_id),FOREIGN KEY(post_id) REFERENCES posts(id) ON DELETE CASCADE,FOREIGN KEY(reporter_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,actor_id INTEGER NOT NULL,post_id INTEGER,type TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE CASCADE);
`);
app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"40kb"}));
app.use(session({
  store:new SQLiteStore({db:"sessions.sqlite",dir:process.env.SESSION_DIR || __dirname,table:"sessions"}),
  name:"twitora.sid",secret:SESSION_SECRET,resave:false,saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:30*24*60*60*1000}
}));
app.use(express.static(__dirname));
const clean=(v,n)=>String(v??"").trim().slice(0,n);
const userFor=req=>req.session.userId?db.prepare("SELECT id,name,username FROM users WHERE id=?").get(req.session.userId):null;
const requireUser=(req,res,next)=>{if(!userFor(req))return res.status(401).json({error:"برای این کار اول یک توییت منتشر کن و هویتت را بساز."});next();};
const notify=(userId,actorId,postId,type)=>{if(userId!==actorId)db.prepare("INSERT INTO notifications(user_id,actor_id,post_id,type) VALUES(?,?,?,?)").run(userId,actorId,postId,type);};
const validImage=value=>{if(!value)return null;try{const u=new URL(value);return ["http:","https:"].includes(u.protocol)?u.toString().slice(0,1500):null;}catch{return null;}};

app.get("/api/me",(req,res)=>res.json({user:userFor(req)}));
app.post("/api/first-post",(req,res)=>{
 const name=clean(req.body.name,40),username=clean(req.body.username,20).replace(/^@/,"").toLowerCase();
 const body=clean(req.body.body,280),image=validImage(req.body.imageUrl);
 if(userFor(req))return res.status(409).json({error:"هویت شما قبلاً ساخته شده است."});
 if(name.length<2)return res.status(400).json({error:"نام باید حداقل ۲ حرف باشد."});
 if(!/^[a-z0-9_]{3,20}$/.test(username))return res.status(400).json({error:"نام کاربری باید ۳ تا ۲۰ نویسه انگلیسی، عدد یا _ باشد."});
 if(!body&&!image)return res.status(400).json({error:"متن یا تصویر توییت را وارد کن."});
 try{
  const create=db.transaction(()=>{
   const u=db.prepare("INSERT INTO users(name,username) VALUES(?,?)").run(name,username);
   const uid=Number(u.lastInsertRowid);
   db.prepare("INSERT INTO posts(user_id,body,image_url) VALUES(?,?,?)").run(uid,body,image);
   return uid;
  });
  const uid=create();req.session.userId=uid;req.session.save(err=>{if(err)return res.status(500).json({error:"ذخیره نشست ناموفق بود."});res.json({user:userFor(req)});});
 }catch(e){if(String(e.code).includes("SQLITE_CONSTRAINT"))return res.status(409).json({error:"این نام کاربری قبلاً انتخاب شده است."});res.status(500).json({error:"ساخت هویت انجام نشد."});}
});
app.post("/api/logout",(req,res)=>{req.session.destroy(()=>res.clearCookie("twitora.sid").json({ok:true}));});

const postSelect=`
SELECT p.id,p.body,p.image_url,p.created_at,u.id user_id,u.name,u.username,
(SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) likes,
(SELECT COUNT(*) FROM reposts r WHERE r.post_id=p.id) reposts,
(SELECT COUNT(*) FROM posts rp WHERE rp.reply_to=p.id) replies,
EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=?) liked,
EXISTS(SELECT 1 FROM bookmarks b WHERE b.post_id=p.id AND b.user_id=?) bookmarked,
EXISTS(SELECT 1 FROM reposts r WHERE r.post_id=p.id AND r.user_id=?) reposted
FROM posts p JOIN users u ON u.id=p.user_id`;
app.get("/api/posts",(req,res)=>{
 const me=userFor(req),mode=req.query.mode;
 let where="WHERE p.reply_to IS NULL";
 if(mode==="following"&&me)where+=" AND (u.id=? OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=? AND f.followed_id=u.id))";
 const args=[me?.id||0,me?.id||0,me?.id||0];if(mode==="following"&&me)args.push(me.id,me.id);
 const posts=db.prepare(`${postSelect} ${where} ORDER BY p.id DESC LIMIT 100`).all(...args);res.json({posts});
});
app.post("/api/posts",requireUser,(req,res)=>{
 const body=clean(req.body.body,280),image=validImage(req.body.imageUrl);
 if(!body&&!image)return res.status(400).json({error:"متن یا تصویر توییت را وارد کن."});
 const r=db.prepare("INSERT INTO posts(user_id,body,image_url) VALUES(?,?,?)").run(req.session.userId,body,image);res.json({id:Number(r.lastInsertRowid)});
});
app.post("/api/posts/:id/like",requireUser,(req,res)=>{
 const id=Number(req.params.id),me=req.session.userId;if(!db.prepare("SELECT 1 FROM posts WHERE id=?").get(id))return res.sendStatus(404);
 const exists=db.prepare("SELECT 1 FROM likes WHERE user_id=? AND post_id=?").get(me,id);
 if(exists)db.prepare("DELETE FROM likes WHERE user_id=? AND post_id=?").run(me,id);else{db.prepare("INSERT OR IGNORE INTO likes(user_id,post_id) VALUES(?,?)").run(me,id);const p=db.prepare("SELECT user_id FROM posts WHERE id=?").get(id);notify(p.user_id,me,id,"like");}
 res.json({liked:!exists});
});
app.post("/api/posts/:id/repost",requireUser,(req,res)=>{
 const id=Number(req.params.id),me=req.session.userId;if(!db.prepare("SELECT 1 FROM posts WHERE id=?").get(id))return res.sendStatus(404);
 const ex=db.prepare("SELECT 1 FROM reposts WHERE user_id=? AND post_id=?").get(me,id);
 if(ex)db.prepare("DELETE FROM reposts WHERE user_id=? AND post_id=?").run(me,id);else{db.prepare("INSERT OR IGNORE INTO reposts(user_id,post_id) VALUES(?,?)").run(me,id);const p=db.prepare("SELECT user_id FROM posts WHERE id=?").get(id);notify(p.user_id,me,id,"repost");}res.json({reposted:!ex});
});
app.post("/api/posts/:id/bookmark",requireUser,(req,res)=>{
 const id=Number(req.params.id),me=req.session.userId;if(!db.prepare("SELECT 1 FROM posts WHERE id=?").get(id))return res.sendStatus(404);
 const ex=db.prepare("SELECT 1 FROM bookmarks WHERE user_id=? AND post_id=?").get(me,id);if(ex)db.prepare("DELETE FROM bookmarks WHERE user_id=? AND post_id=?").run(me,id);else db.prepare("INSERT OR IGNORE INTO bookmarks(user_id,post_id) VALUES(?,?)").run(me,id);res.json({bookmarked:!ex});
});
app.post("/api/posts/:id/reply",requireUser,(req,res)=>{
 const body=clean(req.body.body,280),id=Number(req.params.id);if(!body)return res.status(400).json({error:"متن پاسخ خالی است."});
 const p=db.prepare("SELECT user_id FROM posts WHERE id=?").get(id);if(!p)return res.sendStatus(404);
 const r=db.prepare("INSERT INTO posts(user_id,body,reply_to) VALUES(?,?,?)").run(req.session.userId,body,id);notify(p.user_id,req.session.userId,id,"reply");res.json({id:Number(r.lastInsertRowid)});
});
app.post("/api/users/:id/follow",requireUser,(req,res)=>{
 const target=Number(req.params.id),me=req.session.userId;if(target===me)return res.status(400).json({error:"نمی‌توانی خودت را دنبال کنی."});
 if(!db.prepare("SELECT 1 FROM users WHERE id=?").get(target))return res.sendStatus(404);
 const ex=db.prepare("SELECT 1 FROM follows WHERE follower_id=? AND followed_id=?").get(me,target);
 if(ex)db.prepare("DELETE FROM follows WHERE follower_id=? AND followed_id=?").run(me,target);else{db.prepare("INSERT OR IGNORE INTO follows(follower_id,followed_id) VALUES(?,?)").run(me,target);notify(target,me,null,"follow");}res.json({following:!ex});
});
app.delete("/api/posts/:id",requireUser,(req,res)=>{
 const id=Number(req.params.id);const r=db.prepare("DELETE FROM posts WHERE id=? AND user_id=?").run(id,req.session.userId);if(!r.changes)return res.status(404).json({error:"توییت پیدا نشد یا متعلق به شما نیست."});res.json({deleted:true});
});
app.get("/api/users/:id",(req,res)=>{
 const id=Number(req.params.id),me=userFor(req);
 const user=db.prepare(`SELECT id,name,username,(SELECT COUNT(*) FROM follows WHERE followed_id=users.id) followers_count,(SELECT COUNT(*) FROM follows WHERE follower_id=users.id) following_count,(SELECT COUNT(*) FROM posts WHERE user_id=users.id) posts_count,EXISTS(SELECT 1 FROM follows WHERE follower_id=? AND followed_id=users.id) following FROM users WHERE id=?`).get(me?.id||0,id);
 if(!user)return res.sendStatus(404);
 const posts=db.prepare(`${postSelect} WHERE p.user_id=? ORDER BY p.id DESC LIMIT 50`).all(me?.id||0,me?.id||0,me?.id||0,id);res.json({user,posts});
});
app.get("/api/search",(req,res)=>{
 const q="%"+clean(req.query.q,60).replace(/[%_]/g,"")+"%";const me=userFor(req);
 const users=db.prepare("SELECT id,name,username FROM users WHERE name LIKE ? OR username LIKE ? LIMIT 20").all(q,q);
 const posts=db.prepare(`${postSelect} WHERE p.body LIKE ? ORDER BY p.id DESC LIMIT 30`).all(me?.id||0,me?.id||0,me?.id||0,q);res.json({users,posts});
});
app.get("/api/bookmarks",requireUser,(req,res)=>{const me=req.session.userId;const posts=db.prepare(`${postSelect} JOIN bookmarks b ON b.post_id=p.id WHERE b.user_id=? ORDER BY b.rowid DESC`).all(me,me,me,me);res.json({posts});});
app.get("/api/notifications",requireUser,(req,res)=>{
 const items=db.prepare(`SELECT n.created_at,n.type,u.name,u.username FROM notifications n JOIN users u ON u.id=n.actor_id WHERE n.user_id=? ORDER BY n.id DESC LIMIT 50`).all(req.session.userId);
 res.json({items:items.map(n=>({...n,text:n.type==="like"?`${n.name} توییتت را پسندید.`:n.type==="reply"?`${n.name} به توییتت پاسخ داد.`:n.type==="follow"?`${n.name} دنبالت کرد.`:`${n.name} توییتت را بازنشر کرد.`}))});
});
app.post("/api/posts/:id/report",requireUser,(req,res)=>{
 const id=Number(req.params.id),reason=clean(req.body.reason,60),details=clean(req.body.details,500);
 if(!db.prepare("SELECT 1 FROM posts WHERE id=?").get(id))return res.sendStatus(404);
 if(!["هرزنامه","آزار و توهین","محتوای نامناسب","اطلاعات نادرست","سایر"].includes(reason))return res.status(400).json({error:"دلیل گزارش معتبر نیست."});
 try{db.prepare("INSERT INTO reports(post_id,reporter_id,reason,details) VALUES(?,?,?,?)").run(id,req.session.userId,reason,details);res.json({ok:true});}
 catch(e){if(String(e.code).includes("SQLITE_CONSTRAINT"))return res.status(409).json({error:"قبلاً این توییت را گزارش کرده‌ای."});res.status(500).json({error:"ثبت گزارش انجام نشد."});}
});
const adminAttempts=new Map();
app.post("/api/admin/login",(req,res)=>{
 const now=Date.now(),ip=req.ip,rec=adminAttempts.get(ip)||{count:0,until:0};
 if(rec.until>now)return res.status(429).json({error:"تلاش‌های زیاد؛ کمی بعد دوباره امتحان کن."});
 const password=process.env.ADMIN_PASSWORD;
 if(!password)return res.status(503).json({error:"رمز مدیریت در تنظیمات سرور تعریف نشده است."});
 if(typeof req.body.password!=="string"||req.body.password!==password){rec.count++;if(rec.count>=5){rec.count=0;rec.until=now+10*60*1000;}adminAttempts.set(ip,rec);return res.status(401).json({error:"رمز مدیریت اشتباه است."});}
 adminAttempts.delete(ip);req.session.isAdmin=true;res.json({ok:true});
});
const requireAdmin=(req,res,next)=>req.session.isAdmin?next():res.status(401).json({error:"ابتدا وارد پنل مدیریت شو."});
app.get("/api/admin/reports",requireAdmin,(req,res)=>{
 const reports=db.prepare(`SELECT r.id,r.reason,r.details,r.status,r.created_at,p.id post_id,p.body,u.name,u.username FROM reports r JOIN posts p ON p.id=r.post_id JOIN users u ON u.id=p.user_id ORDER BY CASE r.status WHEN 'open' THEN 0 ELSE 1 END,r.id DESC`).all();res.json({reports});
});
app.patch("/api/admin/reports/:id",requireAdmin,(req,res)=>{
 const status=req.body.status;if(!["dismissed","closed"].includes(status))return res.status(400).json({error:"وضعیت نامعتبر است."});
 db.prepare("UPDATE reports SET status=? WHERE id=?").run(status,Number(req.params.id));res.json({ok:true});
});
app.delete("/api/admin/posts/:id",requireAdmin,(req,res)=>{db.prepare("DELETE FROM posts WHERE id=?").run(Number(req.params.id));res.json({ok:true});});
app.post("/api/admin/logout",requireAdmin,(req,res)=>{req.session.isAdmin=false;res.json({ok:true});});
app.get("/admin",(req,res)=>res.sendFile(path.join(__dirname,"index.html")));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"index.html")));
app.listen(PORT,()=>console.log(`Twitora running on ${PORT}`));
