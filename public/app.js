"use strict";

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const app = {
  preview: new URLSearchParams(location.search).get("preview") === "1" || /\.github\.io$/.test(location.hostname),
  me: null, events: [], view: "discover", mine: "host", phase: "loading", error: "",
  busy: false, dialogMode: "", eventId: null, opener: null
};
const areas = ["大安區", "中山區", "信義區"];
const categories = ["散步", "藝文", "運動", "桌遊"];
const tz = "Asia/Taipei";
const weekday = new Intl.DateTimeFormat("zh-TW", { timeZone:tz, weekday:"short" });
const date = new Intl.DateTimeFormat("zh-TW", { timeZone:tz, month:"numeric", day:"numeric" });
const time = new Intl.DateTimeFormat("zh-TW", { timeZone:tz, hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
const dateTimeParts = new Intl.DateTimeFormat("en-CA", {timeZone:tz, year:"numeric", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"});

const arts = {
  散步:'<path d="M20 65 37 31l15 22 12-18 17 30H20Z" stroke-linejoin="round"/><path d="M30 70h44m-32 7 11-5 8 5 17-6" stroke-linecap="round"/><circle cx="70" cy="21" r="7"/>',
  藝文:'<rect x="22" y="19" width="58" height="53" rx="5"/><path d="M28 60 42 44l10 10 10-13 12 19M34 78h34" stroke-linecap="round" stroke-linejoin="round"/><circle cx="42" cy="35" r="5"/>',
  運動:'<circle cx="51" cy="46" r="28"/><path d="M26 31c12 6 19 17 20 41m8-53c-1 24 8 36 21 43M23 48l55-5" stroke-linecap="round"/>',
  桌遊:'<rect x="19" y="20" width="38" height="39" rx="7" transform="rotate(-12 38 40)"/><rect x="46" y="38" width="37" height="37" rx="7" transform="rotate(15 64 56)" fill="#ffedbe"/><circle cx="32" cy="32" r="2" fill="currentColor"/><circle cx="41" cy="49" r="2" fill="currentColor"/><circle cx="65" cy="57" r="2" fill="currentColor"/>'
};
const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const byStart = (a,b) => a.start.localeCompare(b.start);
const finished = e => new Date(e.start).getTime() <= Date.now();
const own = e => e.hostId === app.me?.id;
const seats = e => Math.max(0,e.capacity-e.count);
const sample = e => app.preview || e.id.startsWith("sample-");

function localTime(value) {
  const p = Object.fromEntries(dateTimeParts.formatToParts(value).map(({type,value})=>[type,value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
function taipeiDay(value) { return Date.parse(localTime(value).slice(0,10)); }
function displayDate(value) {
  const v = new Date(value);
  return `${date.format(v)} ${weekday.format(v)} · ${time.format(v)}`;
}
function sampleData() {
  const when = (offset,hour) => {
    const day = new Date(taipeiDay(new Date()) + offset*86400000).toISOString().slice(0,10);
    return new Date(`${day}T${hour}:00:00+08:00`).toISOString();
  };
  return [
    ["大安森林公園慢走","大安區","散步","大安森林公園・入口廣場",1,"16",8,5,"用一小時散步認識彼此。不趕路，路上有幾次停留，可以一起觀察植物。"],
    ["週末展覽小隊","信義區","藝文","松山文創園區・服務中心外",2,"14",6,4,"先各自看展，之後在園區公共空間交流最喜歡的作品。示例不含展覽門票。"],
    ["下班後一起跑一圈","中山區","運動","花博公園・圓山廣場",4,"19",6,6,"輕鬆跑三公里，能聊天的速度最好。歡迎第一次加入跑團的人。"],
    ["第一次也能玩的桌遊","大安區","桌遊","大安森林公園・公共休憩區",5,"15",8,3,"會從規則簡單的小遊戲開始。沒有經驗不要緊，現場一起學。"],
    ["城市隨手拍","中山區","藝文","台北市立美術館・入口廣場",7,"13",6,2,"用手機記下街角細節，以公共空間和建築為主，不偷拍陌生人。"],
    ["傍晚街區踏查","信義區","散步","四四南村・廣場",8,"17",7,3,"慢慢走過信義區的街巷，從老眷村走至現代建築群。"]
  ].map(([title,area,category,place,d,h,capacity,count,description],i)=>({
    id:`demo-${i}`,title,area,category,place,start:when(d,h),capacity,count,description,hostId:"sample",hostName:"示例發起人",joined:false,cancelled:false
  }));
}
async function request(path, options={}) {
  const response = await fetch(`/api/${path}`, {
    credentials:"same-origin", cache:"no-store", ...options,
    headers:options.body ? {"Content-Type":"application/json"} : undefined
  });
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data) throw new Error(data?.error || (response.ok ? "無法讀取伺服器回應。" : "目前無法連線到活動服務。"));
  return data;
}
async function load({quiet=false}={}) {
  if (!quiet) { app.phase="loading"; render(); }
  try {
    const data = app.preview ? {me:null,events:sampleData()} : await request("state");
    if (!Array.isArray(data.events) || (!app.preview && !data.me)) throw new Error("無法讀取活動資料。");
    app.me=data.me; app.events=data.events; app.phase="ready"; app.error="";
  } catch (ex) {
    app.phase="error"; app.error=ex.message === "Failed to fetch" ? "與活動服務的連線中斷。" : ex.message;
  }
  render();
  return app.phase === "ready";
}
function filtered() {
  const q = $("#query").value.trim().toLocaleLowerCase("zh-TW");
  const area = $("#area").value, category = $("#category").value, day = $("#day").value;
  const base = taipeiDay(new Date()), wd = new Date(base).getUTCDay();
  const weekend = wd === 0 ? base-86400000 : base+((6-wd)*86400000);
  return app.events.filter(e => {
    if (e.cancelled || finished(e) || (area && e.area!==area) || (category && e.category!==category) || ($("#available").checked && !seats(e))) return false;
    if (q && !`${e.title} ${e.area} ${e.category} ${e.place} ${e.description}`.toLocaleLowerCase("zh-TW").includes(q)) return false;
    const eventDay = taipeiDay(new Date(e.start));
    return !day || (day==="today" && eventDay===base) || (day==="week" && eventDay>=base && eventDay<base+7*86400000) || (day==="weekend" && eventDay>=weekend && eventDay<=weekend+86400000);
  }).sort(byStart);
}
function status(e) {
  if (e.cancelled) return ["已取消",true];
  if (finished(e)) return ["已開始",true];
  if (own(e)) return ["我發起的",false];
  if (e.joined) return ["已報名",false];
  return seats(e) ? [`剩 ${seats(e)} 個名額`,false] : ["已額滿",true];
}
function cards(events) {
  return events.map(e=>{
    const [label, inactive]=status(e);
    return `<article class="card">
      <div class="card-visual" data-category="${esc(e.category)}"><span class="category-tag">${esc(e.category)}</span>${sample(e) ? '<span class="sample-tag">示範活動</span>' : ""}
      <svg class="card-art" aria-hidden="true" viewBox="0 0 100 90" fill="none" stroke="currentColor" stroke-width="2.5">${arts[e.category]||""}</svg></div>
      <div class="card-body"><time datetime="${esc(e.start)}">${displayDate(e.start)}</time>
      <h3>${esc(e.title)}</h3><p class="card-place">${esc(e.area)} · ${esc(e.place)}</p>
      <div class="capacity-row"><progress class="capacity-gauge" max="${e.capacity}" value="${Math.min(e.count,e.capacity)}" aria-label="已使用名額"></progress><span>${e.count} / ${e.capacity} 人</span></div>
      <div class="card-foot"><span class="chip ${inactive?"inactive":""}">${label}</span><button class="button view-event" data-event="${esc(e.id)}" aria-label="查看活動：${esc(e.title)}">查看活動 <span aria-hidden="true">↗</span></button></div></div>
    </article>`;
  }).join("");
}
function empty(title, explainer="", action="", text="") {
  return `<div class="empty"><h3>${title}</h3>${explainer ? `<p>${explainer}</p>` : ""}${action ? `<button class="button" data-page-action="${action}">${text}</button>`:""}</div>`;
}
function render() {
  const discover = app.view==="discover";
  $("#hero").hidden=!discover; $("#discover").hidden=!discover; $("#mine").hidden=discover;
  $("#preview-banner").hidden=!app.preview;
  $("#create").disabled=app.preview || app.phase!=="ready" || app.busy;
  if (app.preview) $("#create").title="靜態預覽不可發起活動";
  $$(".nav-btn").forEach(b=>b.dataset.view===app.view ? b.setAttribute("aria-current","page") : b.removeAttribute("aria-current"));
  $$("[data-mine]").forEach(b=> b.setAttribute("aria-pressed",String(b.dataset.mine===app.mine)));
  $("#identity").textContent=app.me ? `此瀏覽器身分：${app.me.name}` : "";
  const grid = $(discover ? "#discover-grid" : "#mine-grid");
  $$("[data-category-filter]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.categoryFilter===$("#category").value)));
  $("#clear-filters").hidden=!($("#query").value||$("#area").value||$("#category").value||$("#day").value||$("#available").checked);
  if (app.phase!=="ready") {
    $("#result-count").textContent="";$("#visible-events").textContent="—";$("#available-events").textContent="—";
    grid.innerHTML=app.phase==="loading" ? empty("正在載入活動…") : empty("活動暫時無法載入",esc(app.error),"retry","再試一次");
    $("#announce").textContent=app.phase==="loading" ? "正在載入活動" : `活動無法載入。${app.error}`;
    return;
  }
  const events = discover ? filtered() : app.events.filter(e=>app.mine==="host"?own(e):e.joined).sort(byStart);
  $("#result-count").textContent=`${events.length} 場活動 · 台北時間`;
  if (discover) {$("#announce").textContent=`找到 ${events.length} 場活動`;$("#visible-events").textContent=events.length;$("#available-events").textContent=events.filter(e=>seats(e)>0).length;}
  if (events.length) grid.innerHTML=cards(events);
  else if (discover) grid.innerHTML=empty("沒有符合的活動","試試不同的地區、類型，或清除目前的篩選條件。","reset","清除篩選");
  else if (app.preview) grid.innerHTML=empty("靜態預覽沒有個人活動","啟動 Sideby 伺服器後，才可用此瀏覽器身分發起或報名活動。","discover","回探索");
  else if (app.mine==="host") grid.innerHTML=empty("你還沒有發起活動","從一個想做的小活動開始。其他同城搭子就能看到它。","create","發起活動");
  else grid.innerHTML=empty("你還沒有報名活動","選一場感興趣的活動，報名後會在這裡顯示。","discover","回探索");
}
function announce(message) {
  $("#announce").textContent=message;
  const el=$("#toast"); el.textContent=message; el.hidden=false;
  clearTimeout(announce.timer);
  announce.timer=setTimeout(()=>{el.hidden=true;},5200);
}
function changeView(view) {
  app.view=view; render();
  const target=$(view==="mine"?"#mine-title":"#discover-title");
  if (view==="discover") { $("#main").focus(); window.scrollTo(0,0); }
  else target.focus();
}
const dialog = $("#dialog");
const content = $("#dialog-content");
function show(mode, id=null) {
  if (app.busy) return;
  if (!dialog.open) app.opener=document.activeElement;
  app.dialogMode=mode; app.eventId=id;
  renderDialog();
  if (!dialog.open) dialog.showModal();
  $("#dialog-title").focus();
}
function dialogMarkup({label,title,inner}) {
  return `<p class="detail-heading-tag">${label}</p><h2 id="dialog-title" tabindex="-1">${title}</h2>${inner}`;
}
function detail(e) {
  const manageable = !app.preview && own(e) && !e.cancelled && !finished(e);
  const actionable = !app.preview && !own(e) && !e.cancelled && !finished(e);
  const label = e.cancelled ? "已取消" : finished(e) ? "活動已開始" : e.joined && !own(e) ? "已報名" : seats(e) ? `剩 ${seats(e)} 個名額` : "已額滿";
  const action = manageable ? '<button class="button primary" data-dialog="edit">編輯活動</button><button class="button" data-dialog="confirm-cancel">取消這場活動</button>'
    : actionable && e.joined ? '<button class="button" data-mutation="withdraw">取消報名</button>'
    : actionable && seats(e) ? '<button class="button primary" data-dialog="confirm-join">報名活動</button>' : "";
  return dialogMarkup({label:`${esc(e.category)} · ${esc(e.area)}`,title:esc(e.title),inner:`
    <div class="detail-meta">
      <p class="detail-line"><strong>時間：</strong><time datetime="${esc(e.start)}">${displayDate(e.start)}（台北時間）</time></p>
      <p class="detail-line"><strong>集合：</strong>${esc(e.place)}</p>
      <p class="detail-line"><strong>發起人：</strong>${esc(e.hostName)}${own(e)?"（你）":""}</p>
      <p class="detail-line"><strong>名額：</strong>${e.count} / ${e.capacity} 人（含發起人） · ${label}</p>
    </div>
    <p class="detail-description">${esc(e.description)}</p>
    <p class="dialog-note">${app.preview?"此為示範活動，不是真實聚會。靜態預覽不可報名。":sample(e)?"此為示範活動，不是真實聚會。報名只用於體驗功能，請勿到場。":"限年滿 18 歲。請只在公共場所見面，不交換私人地址或聯絡資料。"}</p>
    <p data-error class="error" role="alert"></p>
    ${action ? `<div class="detail-actions">${action}</div>`:""}`
  });
}
function optionList(items, chosen) {
  return items.map(item=>`<option${item===chosen?" selected":""}>${item}</option>`).join("");
}
function eventForm(e) {
  return dialogMarkup({label:e?"HOST · 編輯":"HOST · 發起",title:e?"編輯活動":"發起活動",inner:`
  <form id="event-form" class="form-grid">
    <label class="wide"><span>活動名稱</span><input name="title" maxlength="50" value="${esc(e?.title)}" required placeholder="例如：週末公園散步"></label>
    <label><span>地區</span><select name="area" required><option value="">請選擇</option>${optionList(areas,e?.area)}</select></label>
    <label><span>活動類型</span><select name="category" required><option value="">請選擇</option>${optionList(categories,e?.category)}</select></label>
    <label class="wide"><span>集合的公共場所</span><input name="place" maxlength="80" value="${esc(e?.place)}" required placeholder="例如：大安森林公園入口廣場" aria-describedby="place-note"></label>
    <p id="place-note" class="wide">只填公共場所名稱及集合點，不填私人地址、座標或聯絡方式。</p>
    <label class="wide"><span>開始時間（台北時間）</span><input name="start" type="datetime-local" value="${e ? localTime(new Date(e.start)) : ""}" required></label>
    <label class="wide"><span>人數上限（含發起人，2–20 人）</span><input name="capacity" type="number" min="${Math.max(2,e?.count||0)}" max="20" step="1" value="${e?.capacity||6}" required></label>
    <label class="wide"><span>活動介紹</span><textarea name="description" maxlength="500" required placeholder="想做什麼？參加的人需要準備什麼？">${esc(e?.description)}</textarea></label>
    <p class="wide">活動資料會顯示給此伺服器的訪客。公開欄位勿填個人資料。你使用的是此瀏覽器身分，不需註冊，也無法跨裝置同步。</p>
    <label class="check wide"><input type="checkbox" required><span>我已年滿 18 歲，並確定沒有填寫私人資料。</span></label>
    <div class="wide" data-error role="alert"></div>
    <div class="wide detail-actions"><button class="button primary" type="submit">${e?"儲存修改":"建立活動"}</button><button class="button" type="button" data-dialog="${e?"details":"close"}">返回</button></div>
  </form>`});
}
function confirmation(join,e) {
  return dialogMarkup({label:join?"JOIN · 報名":"HOST · 取消",title:join?"確認報名":"確定取消活動？",inner:`
    <p class="detail-description">${join ? `你將以此瀏覽器身分報名「${esc(e.title)}」。${sample(e)?"這只是功能示範，不是真實聚會，請勿到場。":""}` : `「${esc(e.title)}」將不再開放報名。已報名者可在「我的活動」看到取消狀態，這個操作無法復原。`}</p>
    <form id="confirm-form" data-action="${join?"join":"cancel"}">
      ${join ? '<label class="check"><input type="checkbox" required><span>我已年滿 18 歲，並同意只在公共場所見面。</span></label>' : ''}
      <p data-error class="error" role="alert"></p>
      <div class="detail-actions"><button class="button primary" type="submit">${join?"確認報名":"確認取消活動"}</button><button class="button" type="button" data-dialog="details">返回活動</button></div>
    </form>`});
}
function renderDialog() {
  const e=app.events.find(e=>e.id===app.eventId);
  const mode=app.dialogMode;
  if (mode==="create") content.innerHTML=eventForm(null);
  else if (!e) content.innerHTML=dialogMarkup({label:"活動",title:"找不到活動",inner:"<p>此活動目前無法載入。</p>"});
  else if (mode==="edit") content.innerHTML=eventForm(e);
  else if (mode.startsWith("confirm-")) content.innerHTML=confirmation(mode==="confirm-join",e);
  else content.innerHTML=detail(e);
}
function setBusy(busy) {
  app.busy=busy;
  $("#close").disabled=busy;
  if (busy) {
    $$("button:not(:disabled)", content).forEach(x=>{x.dataset.busyDisabled="true";x.disabled=true;});
    dialog.setAttribute("aria-busy","true");
  } else {
    $$("[data-busy-disabled]",content).forEach(x=>{x.disabled=false;delete x.dataset.busyDisabled;});
    dialog.removeAttribute("aria-busy");
  }
  $("#create").disabled=busy || app.preview || app.phase!=="ready";
}
async function mutate(action, fields) {
  if (app.busy || app.preview) return;
  const e = app.eventId;
  const trigger = document.activeElement;
  const path = action==="create" ? "events" : action==="edit" ? `events/${encodeURIComponent(e)}` : `events/${encodeURIComponent(e)}/${action}`;
  const error = $("[data-error]",content);
  if (error) error.textContent="";
  setBusy(true);
  try {
    await request(path,{ method:action==="edit"?"PATCH":"POST", body:fields ? JSON.stringify(fields):undefined });
  } catch (ex) {
    setBusy(false);
    if (error) error.textContent=ex.message==="Failed to fetch" ? "連線中斷，無法確認變更。請重新整理以查看目前狀態。" : ex.message;
    if (trigger?.isConnected && trigger.matches("button")) trigger.focus();
    return;
  }
  const refreshed = await load({quiet:true});
  setBusy(false);
  if (action==="create" && refreshed) { app.mine="host"; changeView("mine"); }
  if ((action==="create" || !refreshed) && dialog.open) dialog.close();
  else show("details",e);
  const message={create:"已建立活動",edit:"已儲存修改",join:"已報名",withdraw:"已取消報名",cancel:"已取消活動"}[action];
  const messageWithState = refreshed ? message : `${message}，但無法更新畫面。請再試一次。`;
  announce(messageWithState);
  if (dialog.open) {
    content.insertAdjacentHTML("beforeend",`<p class="dialog-note" role="status">${messageWithState}</p>`);
  }
}
dialog.addEventListener("cancel", e=>{if (app.busy) e.preventDefault();});
dialog.addEventListener("close", ()=>{
  const match = app.eventId ? $$("button[data-event]").find(b=>b.dataset.event===app.eventId && !b.closest("[hidden]")) : null;
  (app.opener?.isConnected && !app.opener.closest("[hidden]") ? app.opener : match || $(app.view==="mine"?"#mine-title":"#discover-title")).focus();
  app.opener=null;
});
$("#close").addEventListener("click",()=>dialog.close());
$("#create").addEventListener("click",()=>show("create"));
$("#home").addEventListener("click",()=>changeView("discover"));
$("#browse").addEventListener("click",()=>{
  $("#discover-title").focus({preventScroll:true});
  $("#discover-title").scrollIntoView({block:"start",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
});
$("#filters").addEventListener("submit",e=>e.preventDefault());
$("#filters").addEventListener("input",render);
document.addEventListener("click", e=>{
  const b=e.target.closest("button");
  if (!b || b.disabled) return;
  const d=b.dataset;
  if (b.hasAttribute("data-category-filter")) {$("#category").value=d.categoryFilter;render();}
  else if (d.view) changeView(d.view);
  else if (d.mine) {app.mine=d.mine;render();}
  else if (d.event) show("details",d.event);
  else if (d.dialog==="close") dialog.close();
  else if (d.dialog) show(d.dialog,app.eventId);
  else if (d.mutation) mutate(d.mutation);
  else if (d.pageAction==="retry") load().then(()=>$(app.view==="mine"?"#mine-title":"#discover-title").focus());
  else if (d.pageAction==="reset") {$("#filters").reset();render();$("#query").focus();}
  else if (d.pageAction==="discover") changeView("discover");
  else if (d.pageAction==="create") show("create");
});
dialog.addEventListener("submit", e=>{
  e.preventDefault();
  const form=e.target;
  if (form.id==="confirm-form") { mutate(form.dataset.action);return; }
  if (form.id!=="event-form") return;
  const fields=Object.fromEntries(new FormData(form));
  fields.start += ":00+08:00";
  fields.capacity = Number(fields.capacity);
  if (Date.parse(fields.start)<=Date.now()) {
    $("[data-error]",form).textContent="開始時間必須晚於現在（台北時間）。";
    form.elements.start.focus();
    return;
  }
  mutate(app.dialogMode,fields);
});
load();
