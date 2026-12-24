const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const vm = require("node:vm");
const {connectionArgs,validateOptions} = require("../vault.js");
const FreeRDPOptions = require("../options.js");
const FreeRDPKeyboard = require("../keyboard.js");
const FreeRDPScreens = require("../screens.js");
const FreeRDPClipFiles = require("../clip-files.js");
function fixture({search="", extra="", direct=true, transport, wt=false}={}) {
  const elements=new Map(), storage=new Map(), calls=[], classes=new Set();
  const classList={add:k=>classes.add(k),remove:k=>classes.delete(k),contains:k=>classes.has(k),toggle:(k,on)=>on?classes.add(k):classes.delete(k)};
  const element=id=>{
    if(!elements.has(id)) elements.set(id,{value:"",checked:false,disabled:false,textContent:"",hidden:true,
      firstChild:{textContent:""},classList,addEventListener(){},appendChild(){},append(s){this.textContent+=s;},focus(){},
      getBoundingClientRect:()=>({top:0,width:1024,height:600}),offsetHeight:64,style:{setProperty(){}},
      matches:()=>false,contains:()=>false,replaceChildren(){},dispatchEvent(){},parentElement:{textContent:id}});
    return elements.get(id);
  };
  element("pass");
  const context={console:{log(){}},URLSearchParams,URL,performance,Promise,TextEncoder,TextDecoder,
    setInterval:()=>1,clearInterval(){},setTimeout:()=>1,clearTimeout(){},
    requestAnimationFrame:fn=>queueMicrotask(fn), MutationObserver:class{observe(){}}, HTMLCanvasElement:function(){},Element:function(){},
    location:{search,pathname:"/",hash:""},history:{replaceState(a,b,url){context.cleanURL=url;}},
    navigator:{keyboard:{}},crossOriginIsolated:true,Option:function(){},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    fetch:()=>Promise.reject(new Error("offline test")),
    document:{getElementById:element,querySelector:element,querySelectorAll:()=>[],exitFullscreen:()=>Promise.resolve(),
      addEventListener(){},body:{classList},documentElement:element("root")},
    AudioContext:function(){this.resume=()=>Promise.resolve();},
    FreeRDPVault:{connectionArgs,validateOptions},FreeRDPCerts:require("../certs.js"),FreeRDPOptions,FreeRDPServerMemory:require("../server-memory.js"),FreeRDPKeyboard,FreeRDPScreens,FreeRDPClipFiles,screen:{},
    WebSocket:class{},directSocketsAvailable:direct,addEventListener(){},useDirectTcp(){context.usedDirect=true;},
    ...(wt?{FreeRDPWebTransport:require("../wt-shim.js"),isSecureContext:true}:{}),
  };
  context.window=context;
  const selected={host:"selected.local:3389",username:"selected-user",password:"bridge-secret",extra:extra||"/gfx:AV1:i444",direct,...(transport?{transport}:{})};
  let locked=false;
  const current={id:"saved-id",name:"Saved",host:"",directHost:"",direct,user:"",extra:"",fullscreen:false,
    session:{...FreeRDPOptions.DEFAULTS},vault:true,vaultSaved:true};
  context.FreeRDPHostsUI={selected:"saved-id",current:()=>current,update:()=>true,onSelect(){},prepare:async()=>{},
    check(){validateOptions(selected.extra);},
    use(password,callback){if(locked)throw new Error("Vault locked");return callback({...selected,...(password!==null?{password}:{})});},lock(){locked=true;context.FreeRDPHostsUI.selected="";element("pass").value="";}};
  vm.createContext(context);vm.runInContext(readFileSync(join(__dirname,"../app.js"),"utf8"),context);
  context.Module.callMain=args=>{calls.push([...args]);context.Module.print("runtime /p:bridge-secret");context.Module.print("runtime mentions bridge-secret");};
  return {context,elements,storage,calls,selected,get locked(){return locked;}};
}
test("connect waits for ready runtime, passes selected host directly, masks logs, clears password and runs once",async()=>{
  const f=fixture();f.elements.get("server").value="wrong-form-host";f.elements.get("pass").value="wrong-form-password";
  const pending=f.context.connect();await Promise.resolve();assert.equal(f.calls.length,0);
  f.context.Module.onRuntimeInitialized();await pending;
  assert.equal(f.calls.length,1);assert.ok(f.calls[0].includes("/v:selected.local:3389"));
  assert.ok(f.calls[0].includes("/u:selected-user"));assert.ok(f.calls[0].includes("/p:bridge-secret"));
  assert.equal(f.context.usedDirect,true);assert.equal(f.locked,true);assert.equal(f.elements.get("pass").value,"");
  for(const value of f.storage.values())assert.ok(!value.includes("bridge-secret"));
  assert.ok(!f.elements.get("log").textContent.includes("bridge-secret"));
  await f.context.connect();assert.equal(f.calls.length,1);
});
test("runtime abort releases waiting connection without exposing selected credentials",async()=>{
  const f=fixture(),pending=f.context.connect();f.context.Module.onAbort("synthetic failure");await pending;
  assert.equal(f.calls.length,0);assert.equal(f.locked,true);
});
test("lock before ready runtime cancels selected-host connection",async()=>{
  const f=fixture(),pending=f.context.connect();f.context.FreeRDPHostsUI.lock();f.context.Module.onRuntimeInitialized();await pending;
  assert.equal(f.calls.length,0);assert.match(f.elements.get("status").textContent,/Selected host changed/);
});
test("the page's own retry leaves a Log someone is reading open; any other connect closes it", async () => {
  for (const [ticked,retrying,staysOpen] of [[false,true,true],[true,true,false],[false,false,false],[true,false,false]]) {
    const f=fixture();
    f.context.Module.onRuntimeInitialized?.();
    f.elements.get("status").textContent="ready";
    vm.runInContext(`logView.following=${ticked}`,f.context);
    f.elements.get("logPanel").open=true;
    await f.context.connect("retry-secret",retrying);
    assert.equal(f.elements.get("logPanel").open,staysOpen,`ticked ${ticked}, retrying ${retrying}`);
  }
});
test("password URL and credential-bearing extra URL options are removed, ignored and never persisted",()=>{
  const f=fixture({search:"?p=url-secret&extra=%2Fp%3Aextra-secret&u=user"});
  assert.equal(f.elements.get("pass").value,"");assert.equal(f.elements.get("extra").value,"");
  assert.equal(f.context.cleanURL,"/?u=user");
  for(const value of f.storage.values()){assert.ok(!value.includes("url-secret"));assert.ok(!value.includes("extra-secret"));}
});
test("manual credential extra options are rejected before saveSettings",async()=>{
  const f=fixture();f.context.FreeRDPHostsUI.selected="";f.elements.get("extra").value="/p:extra-secret";
  f.context.FreeRDPHostsUI.check=()=>validateOptions(f.elements.get("extra").value);
  await f.context.connect();assert.equal(f.calls.length,0);
  for(const value of f.storage.values())assert.ok(!value.includes("extra-secret"));
});

test("switching the selected host during runtime wait aborts without consuming the new host",async()=>{
  const f=fixture(),pending=f.context.connect();
  f.context.FreeRDPHostsUI.selected="other-saved-id";f.selected.password="other-secret";
  f.context.Module.onRuntimeInitialized();await pending;
  assert.equal(f.calls.length,0);assert.match(f.elements.get("status").textContent,/Selected host changed/);
});
test("clearing saved selection cannot fall back to a manual connection during runtime wait",async()=>{
  const f=fixture(),pending=f.context.connect();f.context.FreeRDPHostsUI.selected="";
  f.elements.get("server").value="manual.local:3389";f.elements.get("pass").value="manual-secret";
  f.context.Module.onRuntimeInitialized();await pending;assert.equal(f.calls.length,0);
});

// the codec, sound and clipboard choices of the session settings reach the client; extra options win
async function connectWith(f){const pending=f.context.connect();f.context.Module.onRuntimeInitialized();await pending;return f.calls[0];}
test("session settings are generated for a saved host, its extra options win over the same kind",async()=>{
  const f=fixture({extra:"/gfx:AV1:i420 /bpp:16"});
  f.elements.get("optAudio").checked=false;f.elements.get("optClipboard").checked=false;
  f.context.document.querySelector=sel=>{const m=/name=(\w+)\]:checked/.exec(sel);return m?{value:{codec:"av1-444",strategy:"bandwidth"}[m[1]]}:{parentElement:{textContent:""}};};
  const args=await connectWith(f);
  assert.ok(args.includes("/gfx:AV1:i420"));assert.ok(!args.includes("/gfx:AV1:i444"));
  assert.ok(args.includes("/audio-mode:2"));assert.ok(!args.includes("/sound"));
  assert.ok(args.includes("-clipboard"));assert.ok(args.includes("/network:broadband-low"));assert.ok(args.includes("/bpp:16"));
});
test("the installed app offers RDP-UDP only with a client that has it, UDPSocket, and no multitransport chosen (item 1 B.1)",async()=>{
  const run=async({udp=true,client=true,extra=""}={})=>{
    const f=fixture({extra});f.context.directUdpAvailable=udp;
    const pending=f.context.connect();await Promise.resolve();
    if(client)f.context.Module.freerdpTransports={rdpeudp:true,quic:false};
    f.context.Module.onRuntimeInitialized();await pending;
    return {args:f.calls[0]??[],opted:f.context.Module.websocket.udp};
  };
  let r=await run();
  assert.ok(r.args.includes("/multitransport:udp"));assert.equal(r.opted,true);
  r=await run({client:false});   // today's client: /multitransport takes no value there, never passed
  assert.ok(!r.args.some(a=>/multitransport/.test(a)));assert.equal(r.opted,false);
  r=await run({udp:false});
  assert.ok(!r.args.some(a=>/multitransport/.test(a)));assert.equal(r.opted,false);
  r=await run({extra:"/gfx:AV1:i444 /multitransport:tcp-only"});   // the visitor's own choice wins
  assert.equal(r.args.filter(a=>/multitransport/.test(a)).length,1);assert.equal(r.opted,false);
});

test("the transport mode (2026-12-13): tcp never offers UDP; tcp+udp is passed as /transport or refused with words, never another transport",async()=>{
  const run=async({transport,udp=true,client={rdpeudp:true,quic:false}}={})=>{
    const f=fixture({transport,wt:true});f.context.directUdpAvailable=udp;
    const pending=f.context.connect();await Promise.resolve();
    if(client)f.context.Module.freerdpTransports=client;
    f.context.Module.onRuntimeInitialized();await pending;
    return {args:f.calls[0]??null,opted:f.context.Module.websocket.udp,status:f.elements.get("status").textContent,log:f.elements.get("log").textContent};
  };
  let r=await run({transport:"tcp"});
  assert.ok(!r.args.some(a=>/multitransport|\/transport/.test(a)));assert.equal(r.opted,false);assert.match(r.log,/transport mode: tcp \(forced\)/);
  r=await run({transport:"tcp",client:{rdpeudp:true,quic:false,mode:true}});   // a client that knows /transport gets the mode
  assert.ok(r.args.includes("/transport:tcp"));assert.equal(r.opted,false);
  r=await run({transport:"tcp+udp",client:{rdpeudp:true,quic:false,mode:true}});
  assert.ok(r.args.includes("/transport:tcp+udp"));assert.ok(!r.args.some(a=>/multitransport/.test(a)));assert.equal(r.opted,true);
  r=await run({transport:"tcp+udp"});   // today's client can't force it: refused, nothing started
  assert.equal(r.args,null);assert.match(r.status,/can't force it/);
  r=await run({transport:"tcp+udp",client:{rdpeudp:false,quic:false,mode:true}});
  assert.equal(r.args,null);assert.match(r.status,/without RDP-UDP/);
  r=await run({transport:"tcp+udp",udp:false,client:{rdpeudp:true,quic:false,mode:true}});   // a browser tab
  assert.equal(r.args,null);assert.match(r.status,/only in the installed app/);
  r=await run({transport:"auto",client:{rdpeudp:true,quic:false,mode:true}});
  assert.ok(r.args.includes("/transport:auto"));assert.equal(r.opted,true);
  r=await run({transport:"auto"});   // an older client: as before
  assert.ok(r.args.includes("/multitransport:udp"));assert.ok(!r.args.some(a=>/^\/transport/.test(a)));
});
test("a server without safe encryption: said at once with the two commands, no retry, also in the middle of one; an ordinary loss still retries",async()=>{
  const ended=async(line,tries=0)=>{
    const f=fixture(),pending=f.context.connect();f.context.Module.onRuntimeInitialized();await pending;
    f.context.createFreeRDP=()=>{};   // a client that can start again, with the password kept for it
    vm.runInContext(`again.has = () => true; newClient = () => {}; retry.count = ${tries}; retry.timer = 0;`,f.context);
    f.context.Module.print(line);f.context.sessionEnded(true);
    const el=(id)=>f.elements.get(id);
    return {text:el("endText").textContent,fix:!el("endFix").hidden,again:!el("endReconnect").hidden,bar:!el("endBar").hidden,
      retry:vm.runInContext("({ count: retry.count, timer: retry.timer })",f.context),calls:f.calls.length};
  };
  const refused="[ERROR][com.freerdp.client.SDL] - [handleShow]: ERRCONNECT_NO_SAFE_ENCRYPTION [0x00020021]";
  for(const tries of [0,3]){
    const r=await ended(refused,tries);
    assert.match(r.text,/^Not connected: this server offers no safe encryption\. Your password was not sent\./);
    assert.doesNotMatch(r.text,/Connection lost|sec:rdp/);
    assert.deepEqual([r.bar,r.fix,r.again,r.retry.count,r.retry.timer,r.calls],[true,true,true,0,0,1]);
  }
  const lost=await ended("[ERROR][com.freerdp.client.SDL] - [handleShow]: ERRCONNECT_CONNECT_TRANSPORT_FAILED [0x0002000d]");
  assert.match(lost.text,/^Connection lost\. Reconnecting in 2 s \(try 1 of 8\)/);
  assert.deepEqual([lost.fix,lost.retry.count,lost.retry.timer],[false,1,1]);
});
test("a server without safe encryption at FreeRDP's own reconnect: the client stays, so the page ends the session and says it",async()=>{
  const f=fixture(),pending=f.context.connect();f.context.Module.onRuntimeInitialized();await pending;
  const due=[];f.context.setTimeout=(fn,ms)=>{due.push({fn,ms});return due.length;};f.context.createFreeRDP=()=>{};
  vm.runInContext("again.has = () => true; newClient = () => {};",f.context);
  const watch=()=>due.filter((d)=>d.fn===f.context.clientStuck).map((d)=>d.ms),el=(id)=>f.elements.get(id);
  f.context.Module.print("[ERROR][com.freerdp.core] - [nego_connect]: ERRCONNECT_NO_SAFE_ENCRYPTION [0x00020021]");
  assert.deepEqual(watch(),[]);   // a first connection's client exits by itself
  f.context.Module.print("[WARN][com.freerdp.client.common] - [client_auto_reconnect_do]: Autoreconnect aborted: no safe encryption with this server");
  assert.deepEqual(watch(),[1000]);
  f.context.clientStuck();
  assert.match(el("endText").textContent,/^Not connected: this server offers no safe encryption\. Your password was not sent\./);
  assert.deepEqual([el("endFix").hidden,el("endReconnect").hidden,vm.runInContext("retry.count + ' ' + crash.running",f.context),f.calls.length],[false,false,"0 false",1]);
});
