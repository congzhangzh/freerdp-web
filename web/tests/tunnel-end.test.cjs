// node --test web/tests/tunnel-end.test.cjs: a gateway at this device (an SSH tunnel's end) that the browser blocks, or
// where nobody listens, is said as such
"use strict";
const { test } = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
// bridge.test.cjs's page without a browser (its fixture, everything before its first test), which can also make an element
const bridge = fs.readFileSync(path.join(__dirname, "bridge.test.cjs"), "utf8"), doc = "document:{getElementById:element,";
assert.ok(bridge.includes(doc));
const fixture = new Function("require", "__dirname", bridge.slice(0, bridge.indexOf("\ntest(")).replace(doc, doc + 'createElement:tag=>element("made-"+tag),') + "\nreturn fixture;")(require, __dirname);

test("the SSH tunnel's end blocked by the browser: said as such and no retry, but only on the browser's own word",async()=>{
  // Node's own navigator carries the permission: wt-shim.js is loaded outside the page's context
  const had=Object.getOwnPropertyDescriptor(globalThis.navigator,"permissions"),status={state:"prompt",addEventListener(){}};
  Object.defineProperty(globalThis.navigator,"permissions",{configurable:true,value:{query:async()=>status}});
  try{
    for(const state of ["denied","prompt","granted"]){
      status.state="prompt";const f=fixture({direct:false,wt:true});
      f.selected.host="127.0.0.1:3390";f.context.FreeRDPHostsUI.current().host="127.0.0.1:3390";
      const pending=f.context.connect();await Promise.resolve();f.context.Module.onRuntimeInitialized();await pending;
      assert.equal(f.calls.length,1);status.state=state;f.context.sessionEnded(true);
      const said=f.elements.get("endText").textContent;
      if(state==="denied"){assert.match(said,/blocks this page from reaching apps on this device \(127\.0\.0\.1:3390\)/);assert.equal(f.elements.get("endReconnect").hidden,true);}
      else assert.doesNotMatch(said,/blocks this page/,state);
      // nobody listens there and nothing ever stood: said at once, no retry by itself; a crashed client (no socket failed) is not that
      if(state==="denied")continue;
      vm.runInContext("clearTimeout(retry.timer);retry.count=0;conn.noAnswer=true",f.context);f.context.sessionEnded(true);
      assert.equal(f.elements.get("endText").textContent,"Nothing answers at 127.0.0.1:3390. Is the SSH tunnel running?"+(state==="prompt"?" If your browser asks about apps on this device, choose Allow.":""));
      assert.equal(f.elements.get("endReconnect").hidden,false);assert.equal(vm.runInContext("retry.count",f.context),0);
      // the same while a session that was there is being tried again: it goes on trying
      vm.runInContext("retry.count=1",f.context);f.context.sessionEnded(true);
      assert.doesNotMatch(f.elements.get("endText").textContent,/Nothing answers/);
    }
  }finally{if(had)Object.defineProperty(globalThis.navigator,"permissions",had);else delete globalThis.navigator.permissions;}
});
