let mode = "login";
let me = null;
const $ = id => document.getElementById(id);
async function api(url, options={}) {
  const res = await fetch(url, {headers:{"Content-Type":"application/json"}, ...options});
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || "خطایی رخ داد.");
  return data;
}
function setMode(next){
  mode=next;
  document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===mode));
  $("authSubmit").textContent=mode==="login"?"ورود به تویتورا":"ساخت حساب";
  $("authError").textContent="";
}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>setMode(b.dataset.tab)));
$("authForm").addEventListener("submit",async e=>{
  e.preventDefault(); $("authError").textContent="";
  try{
    const data=await api(mode==="login"?"/api/login":"/api/register",{method:"POST",body:JSON.stringify({name:$("name").value,username:$("username").value})});
    me=data.user; renderAuth(); await loadFeed();
  }catch(err){$("authError").textContent=err.message;}
});
function renderAuth(){
  $("auth").classList.toggle("hidden",!!me);
  $("composer").classList.toggle("hidden",!me);
  $("logoutBtn").classList.toggle("hidden",!me);
  $("profileBox").textContent=me?`${me.name} · @${me.username}`:"برای شروع وارد شو.";
}
$("logoutBtn").onclick=async()=>{await api("/api/logout",{method:"POST"});me=null;renderAuth();loadFeed();};
$("postBody").addEventListener("input",()=>{$("counter").textContent=`${$("postBody").value.length} / ۲۸۰`;});
$("postForm").addEventListener("submit",async e=>{
  e.preventDefault();
  try{await api("/api/posts",{method:"POST",body:JSON.stringify({body:$("postBody").value})});$("postBody").value="";$("counter").textContent="۰ / ۲۸۰";await loadFeed();}
  catch(err){alert(err.message);}
});
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
function postHTML(p){
  const own=me&&me.id===p.user_id;
  return `<article class="card post"><div class="post-top"><div class="userline"><div class="avatar">${esc(p.name.slice(0,1))}</div><div><strong>${esc(p.name)}</strong><div class="username">@${esc(p.username)}</div></div></div><span class="date">${new Date(p.created_at+"Z").toLocaleString("fa-IR")}</span></div><div class="post-body">${esc(p.body)}</div><div class="post-actions"><button class="action ${p.liked?"on":""}" data-like="${p.id}">♥ ${p.likes}</button>${me&&!own?`<button class="action" data-follow="${p.user_id}">${p.following?"دنبال می‌کنی":"دنبال کردن"}</button>`:""}${own?`<button class="action" data-delete="${p.id}">حذف</button>`:""}</div></article>`;
}
async function loadFeed(){
  try{
    const {posts}=await api("/api/posts");
    $("feed").innerHTML=posts.length?posts.map(postHTML).join(""):'<div class="card empty">هنوز توییتی منتشر نشده؛ اولین نفر باش! ✨</div>';
  }catch{$("feed").innerHTML='<div class="card empty">بارگذاری نوشته‌ها ناموفق بود.</div>';}
}
$("feed").addEventListener("click",async e=>{
  const like=e.target.closest("[data-like]"), follow=e.target.closest("[data-follow]"), del=e.target.closest("[data-delete]");
  try{
    if(like) await api(`/api/posts/${like.dataset.like}/like`,{method:"POST"});
    if(follow) await api(`/api/users/${follow.dataset.follow}/follow`,{method:"POST"});
    if(del&&confirm("این توییت حذف شود؟")) await api(`/api/posts/${del.dataset.delete}`,{method:"DELETE"});
    if(like||follow||del) await loadFeed();
  }catch(err){alert(err.message);}
});
$("refreshBtn").onclick=loadFeed;
$("themeBtn").onclick=()=>{document.body.classList.toggle("dark");localStorage.setItem("twitora-theme",document.body.classList.contains("dark")?"dark":"light");};
if(localStorage.getItem("twitora-theme")==="dark")document.body.classList.add("dark");
(async()=>{try{me=(await api("/api/me")).user;}catch{}renderAuth();loadFeed();})();
