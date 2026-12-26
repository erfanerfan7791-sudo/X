let me = null, currentView = "home", feedMode = "for-you", adminMode = false;
const $ = id => document.getElementById(id);
async function api(url, options={}) {
  const res = await fetch(url, {credentials:"same-origin", headers:{"Content-Type":"application/json", ...(options.headers||{})}, ...options});
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || "خطایی رخ داد.");
  return data;
}
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function showModal(html){$("modalContent").innerHTML=html;$("modal").classList.remove("hidden");}
function closeModal(){$("modal").classList.add("hidden");$("modalContent").innerHTML="";}
$("modalClose").onclick=closeModal;
$("modal").addEventListener("click",e=>{if(e.target===$("modal"))closeModal();});
function renderAccount(){
  $("accountChip").innerHTML=me?`<div class="avatar">${esc(me.name.slice(0,1))}</div><div><b>${esc(me.name)}</b><small>@${esc(me.username)}</small></div>`:`<div class="avatar">؟</div><div><b>مهمان</b><small>برای توییت آماده‌ای؟</small></div>`;
  $("composerAvatar").textContent=me?me.name.slice(0,1):"؟";
}
function askIdentity(body,imageUrl){
  showModal(`<h2>به تویتورا خوش اومدی!</h2><p class="muted">برای اولین توییت، نام و نام کاربری‌ات رو انتخاب کن.</p>
    <form id="identityForm"><input class="field" name="name" maxlength="40" placeholder="نام نمایشی" required>
    <input class="field" name="username" maxlength="20" placeholder="نام کاربری انگلیسی (بدون @)" required>
    <p class="muted">نام کاربری باید یکتا و شامل حروف انگلیسی، عدد یا _ باشد.</p><div class="error" id="identityError"></div><button class="primary-btn">ساخت هویت و انتشار توییت</button></form>`);
  $("identityForm").onsubmit=async e=>{e.preventDefault();const f=new FormData(e.target);try{const d=await api("/api/first-post",{method:"POST",body:JSON.stringify({name:f.get("name"),username:f.get("username"),body,imageUrl})});me=d.user;closeModal();renderAccount();$("postBody").value="";$("imageUrl").value="";await loadFeed();}catch(err){$("identityError").textContent=err.message;}};
}
$("postBody").addEventListener("input",()=>$("counter").textContent=`${$("postBody").value.length} / ۲۸۰`);
$("postForm").onsubmit=async e=>{e.preventDefault();const body=$("postBody").value.trim(),imageUrl=$("imageUrl").value.trim();if(!body&&!imageUrl)return;if(!me){askIdentity(body,imageUrl);return;}try{await api("/api/posts",{method:"POST",body:JSON.stringify({body,imageUrl})});$("postBody").value="";$("imageUrl").value="";$("counter").textContent="۰ / ۲۸۰";await loadFeed();}catch(err){alert(err.message);}};
$("sideCompose").onclick=()=>$("postBody").focus();
function postHTML(p){
 const own=me&&me.id===p.user_id;
 const img=p.image_url?`<img class="post-image" src="${esc(p.image_url)}" alt="تصویر توییت" loading="lazy" onerror="this.remove()">`:"";
 return `<article class="post card" id="post-${p.id}"><div class="avatar">${esc((p.name||"?").slice(0,1))}</div><div class="post-content">
 <div class="post-head"><strong>${esc(p.name)}</strong><span class="username">@${esc(p.username)}</span><span class="date">· ${new Date(p.created_at+"Z").toLocaleString("fa-IR")}</span></div>
 <div class="post-body">${esc(p.body)}</div>${img}
 <div class="post-actions">
 <button class="action" data-reply="${p.id}">↩ پاسخ ${p.replies||0}</button>
 <button class="action ${p.reposted?"on":""}" data-repost="${p.id}">⟳ بازنشر ${p.reposts||0}</button>
 <button class="action ${p.liked?"on":""}" data-like="${p.id}">♥ ${p.likes||0}</button>
 <button class="action ${p.bookmarked?"on":""}" data-bookmark="${p.id}">▣</button>
 ${!own?`<button class="action" data-report="${p.id}">⚑</button>`:""}
 ${own?`<button class="action" data-delete="${p.id}">حذف</button>`:""}
 </div></div></article>`;
}
async function loadFeed(){
  $("feed").classList.remove("hidden");$("profilePanel").classList.add("hidden");$("adminPanel").classList.add("hidden");
  try{const d=await api(`/api/posts?mode=${feedMode}`);$("feed").innerHTML=d.posts.length?d.posts.map(postHTML).join(""):'<div class="empty card">هنوز توییتی منتشر نشده؛ اولین نفر باش! ✨</div>';}
  catch{$("feed").innerHTML='<div class="empty card">بارگذاری توییت‌ها ناموفق بود.</div>';}
}
async function showSearch(q){
 currentView="search";setNav();$("viewTitle").textContent="جست‌وجو";$("feedTabs").classList.add("hidden");$("composer").classList.add("hidden");$("searchBox").classList.remove("hidden");
 if(!q)return;try{const d=await api(`/api/search?q=${encodeURIComponent(q)}`);$("feed").innerHTML=(d.posts||[]).map(postHTML).join("")+(d.users||[]).map(u=>`<div class="post card"><div class="avatar">${esc(u.name.slice(0,1))}</div><div><b>${esc(u.name)}</b><div class="username">@${esc(u.username)}</div><button class="action" data-user="${u.id}">نمایش پروفایل</button></div></div>`).join("")||'<div class="empty">نتیجه‌ای پیدا نشد.</div>';}catch(e){$("feed").textContent=e.message;}
}
$("searchBtn").onclick=()=>showSearch($("searchInput").value.trim());
$("searchInput").addEventListener("keydown",e=>{if(e.key==="Enter")showSearch(e.target.value.trim());});
$("quickSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){ $("searchInput").value=e.target.value;showSearch(e.target.value.trim());}});
async function showProfile(id=me?.id){
 if(!id){showModal("<h2>هنوز هویتی نساختی</h2><p>برای داشتن پروفایل، اولین توییتت رو منتشر کن.</p>");return;}
 $("feed").classList.add("hidden");$("composer").classList.add("hidden");$("feedTabs").classList.add("hidden");$("searchBox").classList.add("hidden");$("profilePanel").classList.remove("hidden");$("viewTitle").textContent="پروفایل";
 const d=await api(`/api/users/${id}`);const u=d.user;
 $("profilePanel").innerHTML=`<div class="profile-hero"><div class="avatar">${esc(u.name.slice(0,1))}</div><h2>${esc(u.name)}</h2><div class="username">@${esc(u.username)}</div><div class="profile-stats"><span><b>${u.following_count}</b> دنبال‌شونده</span><span><b>${u.followers_count}</b> دنبال‌کننده</span><span><b>${u.posts_count}</b> توییت</span></div>${me&&me.id!==u.id?`<button class="primary-btn" data-follow="${u.id}">${u.following?"دنبال می‌کنی":"دنبال کردن"}</button>`:""}</div>${d.posts.map(postHTML).join("")}`;
}
async function showBookmarks(){const d=await api("/api/bookmarks");$("feed").innerHTML=d.posts.map(postHTML).join("")||'<div class="empty">هنوز نشانکی نداری.</div>';$("viewTitle").textContent="نشانک‌ها";}
async function showNotifications(){const d=await api("/api/notifications");$("feed").innerHTML=d.items.map(n=>`<div class="post card"><div class="avatar">♧</div><div>${esc(n.text)}<div class="date">${new Date(n.created_at+"Z").toLocaleString("fa-IR")}</div></div></div>`).join("")||'<div class="empty">اعلان تازه‌ای نداری.</div>';$("viewTitle").textContent="اعلان‌ها";}
function setNav(){document.querySelectorAll("[data-view]").forEach(b=>b.classList.toggle("active",b.dataset.view===currentView));}
async function navigate(view){currentView=view;setNav();$("composer").classList.toggle("hidden",view!=="home");$("feedTabs").classList.toggle("hidden",view!=="home");$("searchBox").classList.toggle("hidden",view!=="search");
 if(view==="home"){ $("viewTitle").textContent="خانه";await loadFeed();}
 else if(view==="profile")await showProfile();
 else if(view==="bookmarks")await showBookmarks();
 else if(view==="notifications")await showNotifications();
 else if(view==="search"){ $("viewTitle").textContent="جست‌وجو";$("feed").innerHTML=""; }
 else if(view==="messages"){ $("viewTitle").textContent="پیام‌ها";$("feed").innerHTML='<div class="empty">پیام خصوصی در نسخه بعدی اضافه می‌شود.</div>'; }
}
document.querySelectorAll("[data-view]").forEach(b=>b.onclick=()=>navigate(b.dataset.view));
document.querySelectorAll("[data-feed]").forEach(b=>b.onclick=()=>{feedMode=b.dataset.feed;document.querySelectorAll("[data-feed]").forEach(x=>x.classList.toggle("active",x===b));loadFeed();});
async function feedAction(e){
 const b=e.target.closest("[data-like],[data-follow],[data-repost],[data-bookmark],[data-delete],[data-reply],[data-report],[data-user]");if(!b)return;
 try{
  if(b.dataset.like)await api(`/api/posts/${b.dataset.like}/like`,{method:"POST"});
  if(b.dataset.follow)await api(`/api/users/${b.dataset.follow}/follow`,{method:"POST"});
  if(b.dataset.repost)await api(`/api/posts/${b.dataset.repost}/repost`,{method:"POST"});
  if(b.dataset.bookmark)await api(`/api/posts/${b.dataset.bookmark}/bookmark`,{method:"POST"});
  if(b.dataset.delete&&confirm("این توییت حذف شود؟"))await api(`/api/posts/${b.dataset.delete}`,{method:"DELETE"});
  if(b.dataset.reply){showModal(`<h2>پاسخ به توییت</h2><form id="replyForm"><textarea class="field" name="body" maxlength="280" required placeholder="پاسخت را بنویس"></textarea><button class="primary-btn">ارسال پاسخ</button></form>`);$("replyForm").onsubmit=async ev=>{ev.preventDefault();try{await api(`/api/posts/${b.dataset.reply}/reply`,{method:"POST",body:JSON.stringify({body:new FormData(ev.target).get("body")})});closeModal();loadFeed();}catch(err){alert(err.message);}};}
  if(b.dataset.report){showModal(`<h2>گزارش توییت</h2><form id="reportForm"><select class="field" name="reason"><option>هرزنامه</option><option>آزار و توهین</option><option>محتوای نامناسب</option><option>اطلاعات نادرست</option><option>سایر</option></select><textarea class="field" name="details" maxlength="500" placeholder="توضیح بیشتر (اختیاری)"></textarea><button class="primary-btn">ارسال گزارش</button></form>`);$("reportForm").onsubmit=async ev=>{ev.preventDefault();try{const f=new FormData(ev.target);await api(`/api/posts/${b.dataset.report}/report`,{method:"POST",body:JSON.stringify({reason:f.get("reason"),details:f.get("details")})});closeModal();alert("گزارش ثبت شد.");}catch(err){alert(err.message);}};}
  if(b.dataset.user)await showProfile(Number(b.dataset.user));
  if(b.dataset.like||b.dataset.follow||b.dataset.repost||b.dataset.bookmark||b.dataset.delete)await (currentView==="profile"?showProfile():loadFeed());
 }catch(err){alert(err.message);}
}
$("feed").addEventListener("click",feedAction);$("profilePanel").addEventListener("click",feedAction);
function toggleTheme(){document.body.classList.toggle("dark");localStorage.setItem("twitora-theme",document.body.classList.contains("dark")?"dark":"light");}
$("themeBtn").onclick=toggleTheme;$("mobileTheme").onclick=toggleTheme;
if(localStorage.getItem("twitora-theme")==="dark")document.body.classList.add("dark");
(async()=>{try{me=(await api("/api/me")).user;}catch{}renderAccount();await loadFeed();})();


// پنل مدیریت
$("adminOpen").onclick=async()=>{
 showModal(`<h2>ورود مدیر</h2><form id="adminLoginForm"><input class="field" type="password" name="password" placeholder="رمز مدیریت" required><div class="error" id="adminError"></div><button class="primary-btn">ورود به پنل</button></form>`);
 $("adminLoginForm").onsubmit=async e=>{e.preventDefault();try{await api("/api/admin/login",{method:"POST",body:JSON.stringify({password:new FormData(e.target).get("password")})});closeModal();await loadAdmin();}catch(err){$("adminError").textContent=err.message;}};
};
async function loadAdmin(){
 $("composer").classList.add("hidden");$("feedTabs").classList.add("hidden");$("searchBox").classList.add("hidden");$("feed").classList.add("hidden");$("profilePanel").classList.add("hidden");$("adminPanel").classList.remove("hidden");$("viewTitle").textContent="پنل مدیریت";
 try{
  const d=await api("/api/admin/reports");
  $("adminPanel").innerHTML=`<div class="profile-hero"><h2>گزارش‌های کاربران</h2><p class="muted">گزارش‌های باز در ابتدا نمایش داده می‌شوند.</p><button class="action" id="adminLogout">خروج از مدیریت</button></div>`+
  (d.reports.map(r=>`<div class="admin-row"><b>گزارش #${r.id} · ${esc(r.reason)}</b><div class="muted">توییت #${r.post_id} از ${esc(r.name)} (@${esc(r.username)}) · ${esc(r.status)}</div><p>${esc(r.body)}</p><p class="muted">${esc(r.details||"بدون توضیح تکمیلی")}</p>${r.status==="open"?`<button class="action" data-dismiss="${r.id}">رد گزارش</button><button class="action" data-close="${r.id}">بستن گزارش</button><button class="action" data-admin-delete="${r.post_id}">حذف توییت</button>`:""}</div>`).join("")||'<div class="empty">گزارشی ثبت نشده است.</div>');
  $("adminLogout").onclick=async()=>{await api("/api/admin/logout",{method:"POST"});$("adminPanel").classList.add("hidden");navigate("home");};
 }catch(err){$("adminPanel").innerHTML=`<div class="empty">${esc(err.message)}</div>`;}
}
$("adminPanel").addEventListener("click",async e=>{
 const b=e.target.closest("[data-dismiss],[data-close],[data-admin-delete]");if(!b)return;
 try{
  if(b.dataset.dismiss)await api(`/api/admin/reports/${b.dataset.dismiss}`,{method:"PATCH",body:JSON.stringify({status:"dismissed"})});
  if(b.dataset.close)await api(`/api/admin/reports/${b.dataset.close}`,{method:"PATCH",body:JSON.stringify({status:"closed"})});
  if(b.dataset.adminDelete&&confirm("توییت گزارش‌شده حذف شود؟"))await api(`/api/admin/posts/${b.dataset.adminDelete}`,{method:"DELETE"});
  await loadAdmin();
 }catch(err){alert(err.message);}
});
