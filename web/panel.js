"use strict";

// Browser-only design preview. Documentation IP ranges and .invalid URLs are intentional.
const protocols = ["Shadowsocks", "VLESS + REALITY", "Hysteria 2"];
const nodes = [
  {id:"hk", name:"Hong Kong", host:"203.0.113.12", local:true, online:true, lines:[1,2]},
  {id:"jp", name:"Tokyo", host:"198.51.100.24", online:true, lines:[0,1]},
  {id:"sg", name:"Singapore", host:"192.0.2.36", online:true, lines:[2]},
  {id:"us", name:"Los Angeles", host:"203.0.113.48", online:false, lines:[0]}
];
const subs = [{id:"travel",name:"Asia Pacific",lines:["hk/1","jp/1","sg/2"]}];
const icons = {
  user:'<circle cx="12" cy="8" r="3.5"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
  nodes:'<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/>',
  link:'<path d="m10 13 4-4m-6 2-2 2a4 4 0 0 0 6 6l3-3m1-3 2-2a4 4 0 0 0-6-6L9 8"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', close:'<path d="m6 6 12 12M18 6 6 18"/>',
  search:'<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  arrow:'<path d="m9 5 7 7-7 7"/>', globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>'
};
const $ = id => document.getElementById(id);
const icon = id => '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24">'+icons[id]+'</svg>';
const esc = value => String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let en = false;
let sequence = 0;
let timer;
const t = (zh, english) => en ? english : zh;
const isDomain = () => location.hash === "#domain";
const isSubs = () => location.hash === "#subscriptions";
const allLines = () => nodes.flatMap(n=>n.lines.map(p=>({key:n.id+"/"+p,label:n.name+" · "+protocols[p]})));
const live = location.protocol !== "file:";
if (!live) {
  const regions = ["中国香港", "日本 东京", "新加坡", "美国 洛杉矶"];
  nodes.forEach((node,index)=>{
    node.network={
      addresses:[{ip:node.host,location:regions[index],asn:"AS"+(64496+index),
        organization:"Example Network",ptr:node.id+".example.invalid"}],
      checked:"2026-01-15T02:30:00Z",protocol:node.lines[0]
    };
    if(node.lines[0]!==2) node.network.tcpMillis=[2,24,0,96][index];
  });
}
let publicURL=live?location.origin:"https://demo.invalid";
const subUrl = sub => publicURL+"/s/"+sub.id;
let realityDefaults={target:"www.cloudflare.com",port:30444};
let signedIn=live?null:false;
async function fetchJSON(path, data, timeout) {
  const options=data ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)} : {};
  if(timeout) options.signal=AbortSignal.timeout?.(timeout);
  const res=await fetch("/api/"+path,options);
  if (!res.ok) {
    if(res.status===401 && path!=="login") {signedIn=false;loginForm();}
    throw Object.assign(Error((await res.text()).trim()),{status:res.status});
  }
  if(res.status===204) return;
  return res.json();
}
async function request(path, data, timeout) {
  const state=await fetchJSON(path,data,timeout);
  if(state===undefined) return;
  nodes.splice(0,nodes.length,...state.nodes);
  subs.splice(0,subs.length,...state.subs);
  publicURL=state.publicURL || location.origin;
  demoAccount.username=state.user;
  realityDefaults=state.realityDefaults||realityDefaults;
  signedIn=true;
}
async function saveLive(path,data,done) {
  const buttons=[...$("body").querySelectorAll("button:enabled")];
  buttons.forEach(b=>b.disabled=true);
  try {await request(path,data);renderList();done();}
  catch(e) {notice(e.message);}
  finally {buttons.forEach(b=>b.disabled=false);}
}
function loginForm(){
  nodes.length=subs.length=0;
  $("domain-form").reset();
  $("domain-status").textContent="";
  renderList();
  dialog(t("管理员登录","Administrator sign-in"),'<form id="login"><label>'+t("用户名","Username")+'<input class="field" name="user" required autocomplete="username"></label><label>'+t("密码","Password")+'<input class="field" type="password" name="password" required autocomplete="current-password"></label><button class="primary">'+t("登录","Sign in")+'</button></form>');
  $("close").hidden=true;
  $("login").onsubmit=e=>{
    e.preventDefault();const f=e.currentTarget;
    saveLive("login",{User:f.user.value,Password:f.password.value},()=>{$("close").hidden=false;$("dialog").close();renderPage();});
  };
}

function notice(message) {
  clearTimeout(timer);
  const output=$($("dialog").open?"form-note":"notice");
  output.textContent=message;
  timer=setTimeout(()=>output.textContent="",2600);
}
function dialog(title,content) {
  closePicker();
  $("form-note").textContent="";
  $("dialog-title").textContent=title;
  $("body").innerHTML=content;
  if (!$("dialog").open) $("dialog").showModal();
}
function renderPage() {
  closePicker();
  const sub=isSubs();
  document.documentElement.lang=en?"en":"zh-CN";
  $("preview").textContent=live?t("管理面板","Control panel"):t("设计预览","Design preview");
  $("language").textContent=en?"中文":"EN";
  const accountLabel=t("用户中心","Account");
  $("account").innerHTML=icon("user")+"<span>"+accountLabel+"</span>";
  $("account").setAttribute("aria-label",accountLabel);
  $("account").title=accountLabel;
  $("nodes-tab").innerHTML=icon("nodes")+t("节点","Nodes");
  $("subs-tab").innerHTML=icon("link")+t("订阅","Subscriptions");
  $("domain-tab").innerHTML=icon("globe")+t("域名配置","Domain settings");
  const domain=isDomain();
  const activeTab=domain?"domain-tab":sub?"subs-tab":"nodes-tab";
  for(const tab of document.querySelectorAll("nav a")){
    if(tab.id===activeTab) tab.setAttribute("aria-current","page");
    else tab.removeAttribute("aria-current");
  }
  $("create").hidden=$("overview").hidden=$("inventory").hidden=domain;
  $("domain-page").hidden=!domain;
  $("title").textContent=domain?t("域名配置","Domain settings"):sub?t("订阅管理","Subscriptions"):t("节点管理","Node management");
  document.title=$("title").textContent+" · EasyNode";
  $("intro").textContent=domain?t("绑定后，你可以用域名登录面板。已有和新建订阅的链接、二维码都会自动使用这个域名。","Connect a domain to sign in to your panel. Links and QR codes for existing and new subscriptions will automatically use this domain."):sub?t("组合节点线路，管理订阅链接与二维码。","Group connections and manage subscription links and QR codes."):t("管理本机与远程服务器，查看节点状态与线路。","Manage local and remote servers, their status and connections.");
  $("close").innerHTML=icon("close");
  $("close").setAttribute("aria-label",t("关闭","Close"));
  if(domain){
    $("address-label").textContent=t("当前面板地址","Current panel address");
    $("current-address").textContent=publicURL;
    $("domain-heading").textContent=t("绑定域名","Connect a domain");
    $("hostname-label").textContent=t("完整域名","Full domain name");
    $("dns-hint").textContent=t("先将域名直接解析到面板服务器，并放行 TCP 80 和 443。如果客户端已导入旧地址，切换后请到「订阅」复制新链接或重新扫码。","Point the domain directly to the panel server and allow TCP ports 80 and 443. If your client already uses the old address, copy the updated link or scan the QR code from Subscriptions after switching.");
    $("domain-submit").textContent=t("验证并启用 HTTPS","Verify and enable HTTPS");
    return;
  }
  $("create").innerHTML=icon("plus")+(sub?t("创建订阅","Create subscription"):t("添加节点","Add node"));
  $("summary-title").textContent=sub?t("订阅概览","Subscription overview"):t("节点概览","Node overview");
  $("list-title").textContent=sub?t("订阅列表","Subscription list"):t("节点列表","Node list");
  $("search-icon").innerHTML=icon("search");
  $("search").placeholder=sub?t("搜索订阅","Find subscription"):t("搜索名称或 IP","Find name or IP");
  $("search").setAttribute("aria-label",$("search").placeholder);
  $("filter").hidden=sub;
  configurePicker($("filter"),t("筛选状态","Filter by status"),[
    {value:"",label:t("全部状态","All states")},{value:"up",label:t("在线","Online")},{value:"down",label:t("离线","Offline")}
  ],$("filter").value);
  renderList();
}
function nodeAddress(node) {
  if (!node.local) return node.host;
  return node.displayIP || (/^[0-9.]+$/.test(node.host) ? node.host : "") || "—";
}
function renderList() {
  const sub=isSubs();
  const stats=sub ? [[subs.length,t("订阅总数","Subscriptions")],[new Set(subs.flatMap(s=>s.lines)).size,t("已选线路","Included lines")],[allLines().length,t("可选线路","Available lines")]]
    : [[nodes.length,t("节点总数","Total nodes")],[nodes.filter(n=>n.online===true).length,t("在线节点","Online nodes")],[allLines().length,t("协议线路","Connections")],[subs.length,t("订阅","Subscriptions")]];
  $("stats").innerHTML=stats.map(([value,label])=>'<div class="stat"><strong>'+value+'</strong><span>'+label+'</span></div>').join("");
  const q=$("search").value.trim().toLowerCase(), filter=$("filter").value;
  const data=(sub?subs:nodes).filter(item=>{
    if (!(item.name+" "+(sub?"":nodeAddress(item))).toLowerCase().includes(q)) return false;
    return sub || !filter || item.online===(filter==="up");
  });
  const headers=sub?[t("订阅名称","Subscription"),t("协议","Protocols"),t("线路","Lines"),t("格式","Format")]:[t("节点名称 / 地址","Node / address"),t("协议","Protocols"),t("状态","Status"),t("部署位置","Location")];
  $("list").innerHTML='<div class="row head" aria-hidden="true">'+headers.map((h,i)=>'<span class="'+(i===3?"kind":"")+'">'+h+'</span>').join("")+'</div>'+data.map(item=>{
    const proto=sub?[...new Set(item.lines.map(key=>Number(key.split("/")[1])))]:item.lines;
    const status=item.probe==="tcp"?(item.online?t("端口可达","Reachable"):t("端口不可达","Unreachable")):item.online===true?t("在线","Online"):item.online===false?t("离线","Offline"):t("待检测","Unchecked");
    const state=sub?item.lines.length+' '+t("条","lines"):'<span class="state '+(item.online?"":"offline")+'"><i class="dot"></i>'+status+'</span>';
    const kind=sub?t("通用订阅","Universal"):item.local?t("本机","Local"):t("远程","Remote");
    const exit=item.network?.addresses[0];
    const summary=exit?[exit.location,exit.organization].filter(Boolean).join(" · "):"";
    return '<div class="row"><div class="node-name"><span class="badge-icon">'+icon(sub?"link":item.local?"nodes":"globe")+'</span><div><b>'+esc(item.name)+(!sub && item.local?'<span class="local-mark">'+t("本机","Local")+'</span>':"")+'</b><small>'+esc(sub?subUrl(item).replace(/^https?:\/\//,""):nodeAddress(item))+'</small>'+(summary?'<small class="network-summary">'+regionFlag(exit.location)+esc(summary)+'</small>':'')+'</div></div><div class="tag-list">'+proto.map(p=>'<span class="tag">'+protocols[p]+'</span>').join("")+'</div><div class="status-cell">'+state+'</div><span class="secondary kind">'+kind+'</span><button class="icon-btn open" data-id="'+esc(item.id)+'" aria-label="'+esc(t("查看 ","View ")+item.name)+'">'+icon("arrow")+'</button></div>';
  }).join("");
  if (!data.length) $("list").insertAdjacentHTML("beforeend",'<p class="empty">'+t("没有符合条件的记录","No matching records")+'</p>');
  $("count").textContent=t("显示 "+data.length+" 项，共 "+(sub?subs:nodes).length+" 项","Showing "+data.length+" of "+(sub?subs:nodes).length);
}
function afterSave(message) {
  $("dialog").close();
  renderList();
  notice(message || (live?t("已保存","Saved"):t("已更新预览","Preview updated")));
}
function showNode(n) {
  const info=n.network;
  const row=(label,value)=>value==null||value===""?"":`<dt>${label}</dt><dd>${esc(value)}</dd>`;
  const addresses=(info?.addresses||[]).map(addr=>`<section class="exit-card"><h3>${addr.ip.includes(":")?"IPv6":"IPv4"} · ${t("出口","Egress")}</h3><strong>${esc(addr.ip)}</strong>
    <dl>${addr.location?`<dt>${t("地区","Region")}</dt><dd>${regionFlag(addr.location)}${esc(addr.location)}</dd>`:""}${row("ASN",addr.asn)}${row(t("网络名称","Network"),addr.organization)}${row(t("反向域名","Reverse DNS"),addr.ptr||"—")}</dl></section>`).join("");
  dialog(n.name,`<div class="form-stack">
    <div><small>${t("服务器地址","Server address")}</small><div>${esc(n.host)} · ${n.local?t("本机","Local"):t("远程","Remote")}</div></div>
    <div class="network-heading"><h3>${t("网络信息","Network details")}</h3><small>${live?"Ping0":t("模拟数据","Sample data")}</small></div>
    ${addresses||'<small>'+t("暂无出口检测结果","No egress result yet")+'</small>'}
    ${info?`<dl class="probe-meta">${row(t("检测线路","Connection tested"),protocols[info.protocol])}${row(t("面板到节点 TCP 延迟","Panel to node TCP latency"),info.tcpMillis==null?null:info.tcpMillis+" ms")}${row(t("上次成功检测","Last successful check"),new Date(info.checked).toLocaleString(en?"en-US":"zh-CN"))}</dl>`:""}
    ${n.lines.includes(1)&&live?`<button class="quiet" id="check-reality">${t("测试已保存的 REALITY 线路","Test saved REALITY connection")}</button><small role="status" id="reality-status"></small>`:""}
    <div class="actions"><button class="quiet" id="edit-node">${t("编辑节点","Edit node")}</button>${live?`<button class="primary" id="refresh-network">${t("重新检测","Check again")}</button>`:""}</div>
  </div>`);
  const check=$("check-reality");
  if(check) check.onclick=async()=>{
    const status=$("reality-status"); check.disabled=true;
    status.textContent=t("正在通过 REALITY 连接 Ping0…","Connecting to Ping0 through REALITY…");
    try { await realityProbe("node/handshake",{ID:n.id});status.textContent=t("REALITY 连接成功","REALITY connection verified"); }
    catch(e){status.textContent=e.message;} finally{check.disabled=false;}
  };
  $("edit-node").onclick=()=>editNode(n);
  const button=$("refresh-network");
  if(button) button.onclick=async()=>{
    button.disabled=true;
    button.textContent=t("正在检测…","Checking…");
    try {
      await request("node/network",{ID:n.id});
      renderList();
      if(button.isConnected && $("dialog").open) showNode(nodes.find(item=>item.id===n.id));
    } catch(error) {
      if(button.isConnected){button.disabled=false;button.textContent=t("重新检测","Check again");$("form-note").textContent=error.message;}
    }
  };
}
async function realityProbe(path,data) {
  const res=await fetch("/api/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  if(res.status===401){signedIn=false;loginForm();}
  if(!res.ok)throw Error((await res.text()).trim());
}
function nodeError(error){
  if(error.name==="TimeoutError") return t("请求超时，请稍后重试。","Request timed out. Try again later.");
  const message=error.message;
  if(en) return message;
  switch(message){
    case "SSH handshake or password authentication failed": return "SSH 握手或认证失败，请检查 SSH 服务和 root 密码。";
    case "Enter a remote public IPv4 address and SSH port": return "请填写远程服务器的公网 IPv4 地址和 SSH 端口。";
    case "Another deployment is in progress": return "已有部署任务正在进行，请稍后再试。";
    case "This IP address belongs to another node": return "该 IP 已被其他节点使用，请检查服务器地址。";
    case "The new IP does not have the original node identity": return "新地址上找不到原节点的身份信息。请确认是同一台服务器。";
    case "Invalid saved node identity": return "远程节点身份文件缺失或损坏。已停止部署，请先检查远程节点配置。";
    case "Remote node address changed; refresh the node list": return "节点地址已变更，请刷新节点列表后重试。";
    case "Unknown remote node": return "找不到原节点，请刷新节点列表。";
    case "Saved SSH host key does not match": return "面板保存的 SSH 指纹已更新，请刷新节点列表。";
    case "SSH host key changed; verify the host": return "连接时 SSH 指纹变了，未发送密码。请重新核对指纹。";
  }
  if(message.startsWith("SSH connection to ")) return "无法连接 SSH，请检查服务器地址和端口。";
  return message;
}
function editNode(n) {
  const field=(label,name,value,attrs="")=>'<label>'+label+'<input class="field" name="'+name+'" value="'+esc(value)+'" '+attrs+'></label>';
  dialog(n?t("编辑节点","Edit node"):t("添加节点","Add node"),'<form id="editor">'+field(t("名称","Name"),"name",n?.name||'','required maxlength="60"')+
    '<label>'+t("部署位置","Location")+'<button type="button" name="mode"></button></label>'+
    '<div id="remote" class="form-stack"><div class="pair">'+field(t("服务器地址","Server address"),"host",n?.host||'','placeholder="203.0.113.10" maxlength="253"')+field(t("SSH 端口","SSH port"),"port",n?.port||22,'type="number" min="1" max="65535" required')+'</div>'+
    field(t("SSH 用户名","SSH username"),"user",n?.user||"root",'maxlength="60"')+
    `<section id="key-review" class="form-stack" hidden>
      <strong class="warn">${t("SSH 指纹已变化","SSH fingerprint changed")}</strong>
      <div><small id="old-address"></small><code id="old-key"></code></div>
      <div><small id="new-address"></small><code id="new-key"></code></div>
      <small>${t("请在服务商的网页控制台运行以下命令，确认其中一条 SHA256 指纹与新指纹完全一致。若不一致，请勿输入密码。","Run this in your VPS provider’s console. One SHA256 fingerprint must match the new key exactly. If none match, do not enter your password.")}</small>
      <code>for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f" -E sha256; done</code>
      <small>${t("如原节点仍在，将沿用原配置。空白服务器将生成新的线路凭据。订阅链接不变，旧服务器上的服务不会自动停止。","The original node keeps its credentials. A blank server gets new ones. Subscription URLs stay the same. This does not stop services on the old server.")}</small>
      <label class="choice"><input type="checkbox" name="confirmKey">${t("我已在服务商控制台核对新指纹，确认重新绑定","I verified the new fingerprint in the provider console and approve rebinding")}</label>
    </section>`+
    field(t("SSH 密码","SSH password"),"pass","",live?'type="password" autocomplete="off"':"disabled placeholder='"+t("预览模式无需凭据","Credentials disabled in preview")+"'")+
    '<small id="host-key" aria-live="polite"></small></div>'+
    '<fieldset><legend>'+t("协议线路","Connections")+'</legend>'+protocols.map((p,i)=>'<label class="choice"><input name="line" type="checkbox" value="'+i+'" '+((n?.lines||[1]).includes(i)?"checked":"")+'>'+p+'</label>').join("")+'</fieldset>'+
    `<details id="reality-options"><summary>${t("REALITY 高级设置","Advanced REALITY settings")}</summary>
    <div class="form-stack"><label>${t("握手目标","Handshake target")}<button type="button" name="preset"></button></label>
    <label id="custom-target">${t("目标域名","Hostname")}<input class="field" name="targetName" maxlength="253" placeholder="tls.example.org"></label>
    ${field(t("节点监听端口（TCP）","Node listening port (TCP)"),"realityPort",n?.reality?.port||30444,'type="number" min="1" max="65535"')}
    <small>${t("更换监听端口后，请放行云安全组和系统防火墙，并刷新订阅。","Allow the new port in both firewalls and refresh your subscription after saving.")}</small>
    ${live?`<button class="quiet" type="button" id="test-target">${t("测试目标 TLS 握手","Test target TLS handshake")}</button><small id="target-status" role="status"></small>`:""}</div></details>`+
    '<small id="node-help" role="status"></small><div class="actions">'+(n?'<button class="quiet" type="button" id="remove">'+t("移除节点","Remove node")+'</button>':'')+'<button class="primary"></button></div></form>');
  const f=$("editor");
  const hasLocal=nodes.some(item=>item.local);
  configurePicker(f.mode,t("部署位置","Location"),[
    {value:"remote",label:t("远程服务器","Remote server")},
    {value:"local",label:t("本机","Panel host"),disabled:!n && hasLocal}
  ],n ? (n.local?"local":"remote") : hasLocal?"remote":"local");
  f.mode.disabled=Boolean(n);
  f.host.readOnly=Boolean(n?.local);
  f.user.readOnly=live;
  let fingerprint=n?.fingerprint||"", testing=false;
  const submit=f.querySelector(".primary"), help=$("node-help"), review=$("key-review"), test=$("test-target");
  const changedEndpoint=()=>n&&!n.local&&(f.host.value.trim()!==n.host||Number(f.port.value)!==(n.port||22));
  const rebinding=()=>Boolean(n&&!n.local&&fingerprint&&fingerprint!==n.fingerprint);
  function submitLabel(){
    const rebind=rebinding(), pending=rebind&&!f.confirmKey.checked;
    review.hidden=!rebind;
    f.pass.disabled=!live||pending;
    f.pass.required=live&&f.mode.value==="remote"&&Boolean(fingerprint)&&!pending;
    if(n) $("remove").disabled=Boolean(changedEndpoint()||rebind||(live&&!n.local&&!fingerprint));
    if(test) test.disabled=rebind||testing;
    submit.disabled=pending||testing;
    submit.textContent=!live?t("保存预览","Save preview"):
      f.mode.value==="local"?t("保存节点","Save node"):
      rebind?t("重新绑定并部署","Rebind and deploy"):
      fingerprint?t("部署并保存","Deploy and save"):t("核对 SSH 指纹","Check SSH fingerprint");
  }
  function showHelp(message,failed=false){
    help.classList.toggle("warn",failed);
    if(help.textContent!==message) help.textContent=message;
  }
  function resetKey(recheck=false){
    const changed=changedEndpoint();
    fingerprint=changed||recheck?"":n?.fingerprint||"";
    if(n||recheck) f.pass.value="";
    f.confirmKey.checked=false;
    if($("target-status")) $("target-status").textContent="";
    $("host-key").textContent=live&&changed?t(
      "原地址 "+n.host+":"+n.port+"。请核对新地址的 SSH 指纹。",
      "Previous address: "+n.host+":"+n.port+". Check the new SSH fingerprint."
    ):"";
    showHelp(live&&changed?t("先核对 SSH 指纹，无需填写密码。原订阅链接会保留。","Check the SSH fingerprint first. No password is needed for this check. Subscription URLs stay the same."):remoteHint);
    submitLabel();
  }
  const remoteHint=live?t("使用 root 登录，仅在本次部署中使用 SSH 密码。","SSH uses root and the password is used for this operation only."):t("示例数据仅在当前页面保留。","Changes last until reload.");
  f.host.oninput=f.port.oninput=()=>resetKey();
  f.confirmKey.onchange=()=>{
    submitLabel();
    if(!f.confirmKey.checked) f.pass.value="";
    showHelp(f.confirmKey.checked?t("输入新服务器的 SSH 密码。部署成功后请刷新原订阅。","Enter the new server’s SSH password. Refresh the existing subscription after deployment."):t("请先核对并确认新指纹，尚未发送密码。","Verify and confirm the new key first. No password has been sent."),!f.confirmKey.checked);
  };
  function targetValue(){return f.preset.value==="custom"?f.targetName.value.trim():f.preset.value;}
  const advanced=$("reality-options");
  function syncAdvanced(){
    const enabled=f.querySelector('[name=line][value="1"]').checked;
    advanced.hidden=!enabled;
    f.realityPort.disabled=f.preset.disabled=!enabled;
    const custom=f.preset.value==="custom";
    $("custom-target").hidden=!custom;f.targetName.required=enabled&&custom;f.targetName.disabled=!enabled||!custom;
    if($("target-status"))$("target-status").textContent="";
  }
  f.querySelectorAll("[name=line]").forEach(box=>box.onchange=syncAdvanced);
  f.preset.onchange=syncAdvanced; f.targetName.oninput=syncAdvanced;
  function mode() {
    const local=f.mode.value==="local";
    const settings=n?.reality||{target:realityDefaults.target,port:local?realityDefaults.port:30444};
    const hosts=["www.cloudflare.com","dl.google.com"];
    configurePicker(f.preset,t("握手目标","Handshake target"),[
      ...hosts.map(value=>({value,label:value})),{value:"custom",label:t("自定义域名","Custom hostname")}
    ],hosts.includes(settings.target)?settings.target:"custom");
    f.targetName.value=settings.target;f.realityPort.value=settings.port;
    syncAdvanced();
    $("remote").hidden=local;
    f.host.required=!local;
    f.port.disabled=local;
    showHelp(live&&local?t("使用独立的本机节点服务。","Uses a dedicated local service."):remoteHint);
    submitLabel();
  }
  async function verifyKey(target){
    if(n&&nodes.some(other=>other.id!==n.id&&!other.local&&other.host===target.Host)){
      throw Error("This IP address belongs to another node");
    }
    const result=await fetchJSON("remote/key",target,60000);
    if(!f.isConnected||target.Host!==f.host.value.trim()||target.Port!==Number(f.port.value))return;
    fingerprint=result.fingerprint;
    if(rebinding()){
      f.pass.value="";
      f.confirmKey.checked=false;
      $("host-key").textContent="";
      $("old-address").textContent=t("原指纹 · ","Previous · ")+n.host+":"+n.port;
      $("old-key").textContent=n.fingerprint;
      $("new-address").textContent=t("新指纹 · ","New · ")+target.Host+":"+target.Port;
      $("new-key").textContent=fingerprint;
      showHelp(t("SSH 指纹已变化。请先核对并确认新指纹，尚未发送密码。","SSH fingerprint changed. Verify the new key first. No password has been sent."),true);
      return;
    }
    $("host-key").textContent=(n?t("与原节点的 SSH 指纹一致：","SSH fingerprint matches the original node: "):t("请核对 SSH 指纹：","Verify SSH fingerprint: "))+fingerprint;
    showHelp(n?t("指纹一致。填写 SSH 密码后部署，保存后请在客户端刷新原订阅。","Fingerprint matched. Enter the SSH password to deploy, then refresh your subscription in the client."):t("请核对上方的 SSH 指纹，确认无误后再部署。","Verify the SSH fingerprint above before deploying."));
  }
  async function saveNode(local,target,data){
    const checking=!local&&!fingerprint;
    const controls=[$("close"),...f.querySelectorAll("input:enabled,button:enabled")];
    controls.forEach(el=>el.disabled=true);
    submit.setAttribute("aria-busy","true");
    submit.textContent=checking?t("获取指纹中","Checking SSH"):local?t("保存中","Saving"):t("部署中","Deploying");
    showHelp(checking?t("正在连接服务器，获取 SSH 指纹…","Connecting to retrieve the SSH fingerprint…"):
      local?t("正在保存本机节点，请稍候。","Saving the local node…"):
      t("已提交部署请求，首次部署可能需要几分钟。请保持页面打开。","Deployment requested. Initial setup may take a few minutes. Keep this page open."));
    const elapsed=document.createElement("span");
    elapsed.setAttribute("aria-hidden","true");
    submit.append(elapsed);
    const start=performance.now();
    function tick(){
      const seconds=Math.floor((performance.now()-start)/1000);
      elapsed.textContent=String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
    }
    tick();
    const interval=setInterval(tick,1000);
    submit.scrollIntoView({block:"nearest"});
    try{
      if(checking) return await verifyKey(target);
      // Allow for the server's ten-minute deployment deadline and final network check.
      if(local) await request("node",data,60000);
      else {
        const Rebind=rebinding()&&f.confirmKey.checked?{Host:n.host,Port:n.port,Fingerprint:n.fingerprint}:undefined;
        await request("remote/save",{...target,...data,ID:n?.id||"",Fingerprint:fingerprint,Rebind,Password:f.pass.value},11*60*1000);
      }
      afterSave(rebinding()?t("节点已重新绑定，请刷新原订阅","Node rebound. Refresh your subscription."):
        changedEndpoint()?t("节点地址已更新，请刷新原订阅","Node address updated. Refresh your subscription."):
        local?t("本机节点已保存","Local node saved"):t("节点已部署并保存","Node deployed and saved"));
    }catch(e){
      if(!f.isConnected) return;
      if(e.message==="SSH host key changed; verify the host") resetKey(true);
      const failed=checking?t("获取 SSH 指纹失败","Could not get SSH fingerprint"):local?t("保存失败","Save failed"):t("部署失败","Deployment failed");
      if(!checking && (e instanceof TypeError || e instanceof SyntaxError || e.name==="TimeoutError" || e.status>=500)){
        showHelp(t("未收到确认，请先刷新节点列表，核实结果后再重试。","Could not confirm the result. Refresh the node list before retrying."),true);
      }else showHelp([failed,nodeError(e)].filter(Boolean).join(" · "),true);
    }finally{
      clearInterval(interval);
      controls.forEach(el=>el.disabled=false);
      submit.removeAttribute("aria-busy");
      if(f.isConnected && $("dialog").open){
        submitLabel();
        (checking&&rebinding()?review:submit).scrollIntoView({block:"nearest"});
      }
    }
  }
  mode(); f.mode.onchange=mode;
  if(test)test.onclick=async()=>{
    const local=f.mode.value==="local", status=$("target-status");
    const Reality={target:targetValue(),port:Number(f.realityPort.value)};
    const target={Host:f.host.value.trim(),Port:Number(f.port.value)};
    testing=test.disabled=submit.disabled=true;
    try{
      if(!local&&!fingerprint){
        status.textContent=t("正在获取 SSH 指纹…","Retrieving the SSH fingerprint…");
        await verifyKey(target);
        if(fingerprint) status.textContent=rebinding()?t("请先完成重新绑定，再测试目标。","Rebind the node before testing."):t("核对上方 SSH 指纹后再次点击测试。","Verify the SSH fingerprint above, then test again.");
        return;
      }
      if(!local&&!f.pass.reportValidity()) return;
      status.textContent=t("正在测试目标…","Checking target…");
      await realityProbe(local?"node/target":"remote/target",{...target,Reality,ID:n?.id||"",Fingerprint:fingerprint,Password:local?"":f.pass.value});
      status.textContent=Reality.target+" · TLS 1.3 / HTTP/2 ✓";
    }catch(e){
      if(e.message==="SSH host key changed; verify the host") resetKey(true);
      status.textContent=nodeError(e);
    }finally{
      testing=false;
      if(f.isConnected){
        submitLabel();
        if(rebinding()) review.scrollIntoView({block:"nearest"});
      }
    }
  };
  if(n) $("remove").onclick=()=>{
    if(live&&!n.local&&!f.pass.value){f.pass.reportValidity();return;}
    confirmRemove(n,false,f.pass.value);
  };
  f.onsubmit=async event=>{
    event.preventDefault();
    if(submit.disabled) return;
    const local=f.mode.value==="local";
    const name=f.elements.namedItem("name").value.trim();
    const host=local?(n?.local?n.host:"127.0.0.1"):f.host.value.trim();
    const lines=[...f.querySelectorAll("[name=line]:checked")].map(input=>Number(input.value));
    const Reality=lines.includes(1)?{target:targetValue(),port:Number(f.realityPort.value)}:undefined;
    if(!lines.length || !name || !host) return showHelp(t("请填写名称、地址并选择协议","Enter a name, address and protocol"),true);
    if(local && nodes.some(other=>other.local && other!==n)) return showHelp(t("本机已经在节点列表中","The panel host is already listed"),true);
    if(live) return saveNode(local,{Host:host,Port:Number(f.port.value)},{Reality,Name:name,Lines:lines.map(String)});
    const item=n||{id:"node-"+(++sequence)};
    if(!n || Boolean(n.local)!==local || n.host!==host){item.online=null;delete item.network;}
    Object.assign(item,{reality:Reality||item.reality,name,host,local,port:Number(f.port.value),user:f.user.value,lines});
    if (!n) nodes.push(item);
    pruneLines();
    afterSave();
  };
}
function pruneLines() {
  const keys=new Set(allLines().map(l=>l.key));
  for(const sub of subs) sub.lines=sub.lines.filter(key=>keys.has(key));
}
function confirmRemove(item,sub,password="") {
  dialog(t("确认移除","Confirm removal"),'<p>'+esc(item.name)+'</p><p class="secondary">'+(sub?t("该订阅链接将失效。","This subscription URL will stop working."):t("此节点的线路也将从订阅中移除。","Its connections will also be removed from subscriptions."))+'</p><div class="actions"><button class="quiet" id="back">'+t("取消","Cancel")+'</button><button class="primary" id="confirm">'+t("移除","Remove")+'</button></div>');
  $("back").onclick=()=>sub?showSub(item):editNode(item);
  $("confirm").onclick=()=>{
    if(live&&!sub&&!item.local) return saveLive("remote/delete",{ID:item.id,Host:item.host,Port:item.port,Fingerprint:item.fingerprint,Password:password},afterSave);
    if(live) return saveLive(sub?"sub/delete":"node/delete",{ID:item.id},afterSave);
    const items=sub?subs:nodes;
    items.splice(items.indexOf(item),1);pruneLines();afterSave();
  };
}
function editSub(s) {
  const lines=allLines();
  dialog(s?t("编辑订阅","Edit subscription"):t("创建订阅","Create subscription"),'<form id="editor"><label>'+t("订阅名称","Name")+'<input class="field" name="name" required maxlength="60" value="'+esc(s?.name||"")+'"></label><fieldset><legend>'+t("选择线路","Select connections")+'</legend>'+
    (lines.map(line=>'<label class="choice"><input type="checkbox" value="'+line.key+'" '+(s?.lines.includes(line.key)?"checked":"")+'>'+esc(line.label)+'</label>').join("")||t("请先添加节点","Add a node first"))+'</fieldset><div class="actions"><button class="primary" '+(!lines.length?"disabled":"")+'>'+t("保存订阅","Save subscription")+'</button></div></form>');
  $("editor").onsubmit=event=>{
    event.preventDefault();
    const f=event.target, name=f.elements.namedItem("name").value.trim();
    const selected=[...f.querySelectorAll(":checked")].map(input=>input.value);
    if(!name||!selected.length) return notice(t("请填写名称并至少选择一条线路","Enter a name and select a connection"));
    if(live) return saveLive("sub",{ID:s?.id||"",Name:name,Lines:selected},()=>showSub(s?subs.find(i=>i.id===s.id):subs.at(-1)));
    const sub=s||{id:"demo-"+(++sequence)};
    Object.assign(sub,{name,lines:selected});
    if(!s) subs.push(sub);
    renderList();showSub(sub);
  };
}
function showSub(s) {
  const url=subUrl(s), qr=qrcode(0,"M");
  qr.addData(url);qr.make();
  dialog(s.name,'<div class="form-stack"><p class="secondary">'+(live?t("在 Clash Verge Rev 或 Shadowrocket 中导入此链接。","Import this link in Clash Verge Rev or Shadowrocket."):t("示例订阅地址仅供设计预览。","This sample URL is for design preview only."))+'</p><img class="qr" alt="'+t("订阅二维码","Subscription QR code")+'" src="'+qr.createDataURL(5,20)+'"><input id="url" class="field" readonly aria-label="'+t("订阅地址","Subscription URL")+'" value="'+esc(url)+'"><div class="actions"><button class="quiet" id="remove">'+t("移除","Remove")+'</button><button class="quiet" id="edit">'+t("编辑线路","Edit connections")+'</button><button class="primary" id="copy">'+t("复制链接","Copy URL")+'</button></div></div>');
  $("edit").onclick=()=>editSub(s);
  $("remove").onclick=()=>confirmRemove(s,true);
  $("copy").onclick=async()=>{
    try {await navigator.clipboard.writeText(url);$("copy").textContent=t("已复制","Copied");}
    catch {$("url").select();$("copy").textContent=t("请手动复制","Copy selection");}
  };
}
// Only a demonstration account, reset on every reload.
const demoAccount = {username:"admin", passwordDigest:null};
const initialDemoPassword = "Deck-preview";
function accountHome() {
  dialog(t("用户中心","Account"),`<div class="form-stack">
    <div class="account-row"><div><small>${t("管理员用户名","Administrator username")}</small><strong>${esc(demoAccount.username)}</strong></div>
      <button class="quiet" id="rename">${t("修改用户名","Change username")}</button></div>
    <div class="account-row"><div><small>${t("登录密码","Password")}</small><strong>••••••••</strong></div>
      <button class="quiet" id="rekey">${t("修改密码","Change password")}</button></div>
    <small>${live?'<button class="quiet" id="logout">'+t("退出登录","Sign out")+'</button>':t("演示账号仅在当前页面生效，刷新后重置。","This demo account resets when you reload the page.")}</small></div>`);
  if(live) $("logout").onclick=()=>saveLive("logout",{},()=>{signedIn=false;loginForm();});
  $("rename").onclick=()=>editAccount(false);
  $("rekey").onclick=()=>editAccount(true);
}
async function configureDomain(event){
  event.preventDefault();
  const form=event.currentTarget, status=$("domain-status");
  if(!live){status.textContent=t("请在已安装的面板中绑定域名。","Open your installed panel to connect a domain.");return;}
  if(!signedIn){loginForm();return;}
  const fields=[...form.querySelectorAll("input,button")];
  fields.forEach(el=>el.disabled=true);
  status.textContent=t("正在校验 DNS 并申请证书…","Checking DNS and requesting a certificate…");
  try {
    const res=await fetch("/api/domain",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({Host:form.hostname.value.trim()})});
    if(res.status===401){signedIn=false;loginForm();return;}
    if(!res.ok) throw Error((await res.text()).trim());
    const {url,current}=await res.json();
    if(current){status.textContent=t("此域名的 HTTPS 已启用。","HTTPS is already active for this domain.");return;}
    const target=new URL(url);
    status.textContent=t("证书已签发，正在等待新地址上线…","Certificate issued. Waiting for the new address…");
    for(let attempt=0;attempt<25;attempt++){
      if(!signedIn) return;
      if(!isDomain()) break;
      await new Promise(resolve=>setTimeout(resolve,1200));
      const ready=await new Promise(resolve=>{
        const img=new Image(), end=setTimeout(()=>resolve(false),2000);
        img.onload=()=>{clearTimeout(end);resolve(true);};
        img.onerror=()=>{clearTimeout(end);resolve(false);};
        img.referrerPolicy="no-referrer";
        img.src=target.origin+"/assets/logo.png?check="+Date.now();
      });
      if(ready && isDomain() && signedIn){location.assign(url);return;}
    }
    status.textContent=t("证书已签发，可通过新地址访问面板：","Certificate issued. Open the panel at ");
    const link=document.createElement("a");link.href=url;link.textContent=url;status.append(link);
  }catch(error){status.textContent=error.message;}
  finally{fields.forEach(el=>el.disabled=false);}
}
async function previewDigest(value) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return new Uint8Array(bytes).join(",");
}
function editAccount(password) {
  const title=password?t("修改密码","Change password"):t("修改用户名","Change username");
  const passwordField=(label,name,attrs="")=>`<label>${label}<input class="field" type="password" name="${name}" required autocomplete="off" ${attrs}></label>`;
  const hint=live?t("请输入当前管理员密码。","Enter your current administrator password."):demoAccount.passwordDigest ? t("使用刚设置的演示密码。","Use your updated demo password.")
    : t("当前演示密码为 Deck-preview。","The current demo password is Deck-preview.");
  dialog(title,`<form id="account-form" autocomplete="off">
    <small>${hint}</small>
    ${passwordField(t("当前密码","Current password"),"current")}
    ${password?passwordField(t("新密码（至少 8 位）","New password (at least 8 characters)"),"next",'minlength="8"')+
      passwordField(t("确认新密码","Confirm new password"),"confirmation"):
      `<label>${t("新用户名","New username")}<input class="field" name="username" value="${esc(demoAccount.username)}" required maxlength="60"></label>`}
    <div class="actions"><button class="quiet" type="button" id="account-back">${t("返回","Back")}</button><button class="primary">${t("保存修改","Save changes")}</button></div>
  </form>`);
  $("account-back").onclick=accountHome;
  $("account-form").onsubmit=async event=>{
    event.preventDefault();
    const f=event.currentTarget;
    if(live){
      if(password && f.next.value!==f.confirmation.value) return notice(t("两次输入的新密码不一致","Passwords do not match"));
      if(!password && !f.username.value.trim()) return notice(t("请输入用户名","Enter a username"));
      return saveLive("account",password?{Current:f.current.value,Password:f.next.value}:{Current:f.current.value,User:f.username.value.trim()},()=>{accountHome();notice(t("已更新","Updated"));});
    }
    const valid=demoAccount.passwordDigest ? await previewDigest(f.current.value)===demoAccount.passwordDigest : f.current.value===initialDemoPassword;
    if(!valid) return notice(t("当前密码不正确","Incorrect current password"));
    if(password) {
      if(f.next.value!==f.confirmation.value) return notice(t("两次输入的新密码不一致","The new passwords do not match"));
      demoAccount.passwordDigest=await previewDigest(f.next.value);
    } else {
      const username=f.username.value.trim();
      if(!username) return notice(t("请输入用户名","Enter a username"));
      demoAccount.username=username;
    }
    accountHome();
    notice(password?t("演示密码已更新","Demo password updated"):t("用户名已更新","Username updated"));
  };
}
$("dialog").addEventListener("cancel",e=>{if((live&&!signedIn)||$("close").disabled)e.preventDefault();});
$("account").onclick=accountHome;
$("domain-form").onsubmit=configureDomain;
$("create").onclick=()=>isSubs()?editSub():editNode();
$("close").onclick=()=>$("dialog").close();
$("dialog").addEventListener("close",()=>{if(!$("dialog").open){closePicker();$("body").replaceChildren();}});
$("search").oninput=renderList;
$("filter").onchange=renderList;
$("language").onclick=()=>{en=!en;renderPage();};
$("list").onclick=event=>{
  const button=event.target.closest("button[data-id]");
  if(!button) return;
  const id=button.dataset.id;
  if(isSubs()) showSub(subs.find(s=>s.id===id));
  else showNode(nodes.find(n=>n.id===id));
};
window.addEventListener("hashchange",()=>{if(live && signedIn!==true){if(signedIn===false) loginForm();return;}if(!$("close").disabled) $("dialog").close();$("search").value="";renderPage();});
if(live){nodes.length=subs.length=0;}
renderPage();
async function restoreSession() {
  try {
    await request("state");
  } catch {
    if(signedIn===false) return; // A 401 already opened the sign-in form.
    dialog(t("暂时无法加载面板","Panel unavailable"),
      '<button class="primary" id="retry-state">'+t("重新加载","Try again")+'</button>');
    $("retry-state").onclick=restoreSession;
    return;
  }
  $("close").hidden=false;
  $("dialog").close();
  renderPage();
}
if(live) restoreSession();
