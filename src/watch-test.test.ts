
import {expect,test} from "bun:test";
import {mkdtempSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {consumeWatchTest} from "./watch-test";
const me="11111111-1111-4111-8111-111111111111",other="22222222-2222-4222-8222-222222222222";
const self=new Set([me]),phrase="SignalBot watch test 1144AABB",now=1730000000000;
const event=(to=me,text=phrase,time=now,from=me)=>({jsonrpc:"2.0",method:"receive",params:{envelope:{sourceUuid:from,syncMessage:{sentMessage:{destinationUuid:to,message:text,timestamp:time}}}}});
test("only an armed, current Note to Self triggers; other chats and replays do not",()=>{
 const dir=mkdtempSync(join(tmpdir(),"signal-watch-test-"));
 const arm=join(dir,"watch-test.json"),sock=join(dir,"rpc.sock");
 try{
  writeFileSync(arm,JSON.stringify({phrase,issued:now}),{mode:0o600});
  expect(consumeWatchTest(sock,event(other),self,now+1000)).toBeUndefined();
  expect(consumeWatchTest(sock,event(me,"my unrelated note"),self,now+1000)).toBeUndefined();
  expect(consumeWatchTest(sock,event(me,phrase,now-6000),self,now+1000)).toBeUndefined();
  expect(consumeWatchTest(sock,event(me,phrase,now,other),self,now+1000)).toBeUndefined();
  expect(consumeWatchTest(sock,event(),self,now+301000)).toBeUndefined();
  expect(consumeWatchTest(sock,event(),self,now+1000)?.text).toBe("The watcher received your Note to Self.");
  expect(consumeWatchTest(sock,event(),self,now+1000)).toBeUndefined();
 }finally{rmSync(dir,{recursive:true});}
});
