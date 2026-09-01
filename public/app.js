const $=id=>document.getElementById(id),login=$("login"),remote=$("remote"),status=$("status"),canvas=$("screen"),stage=$("screenStage"),ctx=canvas.getContext("2d");let socket,startPoint,connected=false,zoom=1;
const setStatus=(text,type="")=>{status.className=`status ${type}`;status.querySelector("span").textContent=text};
const wsUrl=()=>`${location.protocol==="https:"?"wss":"ws"}://${location.host}/ws`;
const send=data=>{if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify(data))};
$("code").value=localStorage.getItem("deviceCode")||"";
$("connect").onclick=()=>{const code=$("code").value.replace(/\D/g,"");const pin=$("pin").value.replace(/\D/g,"");if(code.length<6||code.length>12||pin.length<6||pin.length>8){setStatus("Mã thiết bị cần 6–12 số, PIN cần 6–8 số","error");return}localStorage.setItem("deviceCode",code);setStatus("Đang kết nối…","busy");socket=new WebSocket(wsUrl());socket.binaryType="blob";socket.onopen=()=>send({type:"register",role:"controller",code,pin});socket.onmessage=async event=>{if(typeof event.data==="string"){let msg;try{msg=JSON.parse(event.data)}catch{return}if(msg.type==="connected"){connected=true;login.classList.add("hidden");remote.classList.remove("hidden");$("remoteStatus").textContent="Đã xác thực • Chờ Android"}}else{const bitmap=await createImageBitmap(event.data);canvas.width=bitmap.width;canvas.height=bitmap.height;ctx.drawImage(bitmap,0,0);bitmap.close();$("waiting").classList.add("hidden");$("remoteStatus").textContent="Đang điều khiển"}};socket.onerror=()=>setStatus("Không thể kết nối máy chủ","error");socket.onclose=e=>{if(!connected)setStatus(e.code===1008?"Sai mã/PIN hoặc máy Android chưa online":"Kết nối đã đóng","error");else disconnect()}};
function point(event){const r=canvas.getBoundingClientRect();return{x:Math.max(0,Math.min(1,(event.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(event.clientY-r.top)/r.height))}}
canvas.onpointerdown=e=>{startPoint={...point(e),time:Date.now()};canvas.setPointerCapture(e.pointerId)};
canvas.onpointerup=e=>{if(!startPoint)return;const end=point(e),distance=Math.hypot(end.x-startPoint.x,end.y-startPoint.y);if(distance<.015)send({type:"tap",x:end.x,y:end.y});else send({type:"swipe",x1:startPoint.x,y1:startPoint.y,x2:end.x,y2:end.y,duration:Math.min(1500,Math.max(150,Date.now()-startPoint.time))});startPoint=null};
document.querySelectorAll("[data-action]").forEach(button=>button.onclick=()=>send({type:"global",action:button.dataset.action}));
document.querySelectorAll("[data-screen]").forEach(button=>button.onclick=()=>send({type:"screen",action:button.dataset.screen}));
function disconnect(){connected=false;socket?.close();socket=null;remote.classList.add("hidden");login.classList.remove("hidden");setStatus("Đã ngắt kết nối")}
$("disconnect").onclick=disconnect;$("fullscreen").onclick=()=>document.documentElement.requestFullscreen?.();
function applyZoom(){stage.style.width=`min(100%, ${Math.round(430*zoom)}px)`}
$("zoomOut").onclick=()=>{zoom=Math.max(.55,zoom-.15);applyZoom()};$("zoomIn").onclick=()=>{zoom=Math.min(1.7,zoom+.15);applyZoom()};
if("serviceWorker"in navigator)navigator.serviceWorker.register("/sw.js");
