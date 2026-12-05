
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ACI } from "./contacts";

const MAX_AGE=5*60*1000;
const obj=(x:unknown):Record<string,unknown>=>x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:{};
const aci=(x:unknown)=>typeof x==="string"&&ACI.test(x)?x.toLowerCase():undefined;
const marker=/^SignalBot watch test [A-F0-9]{8}$/;
const file=(socket:string)=>join(dirname(socket),"watch-test.json");

export function armWatchTest(socket:string,now=Date.now()) {
  if(!lstatSync(socket).isSocket())throw Error("Signal service unavailable.");
  const phrase="SignalBot watch test "+randomBytes(4).toString("hex").toUpperCase();
  const target=file(socket), temporary=target+"."+randomBytes(8).toString("hex");
  writeFileSync(temporary,JSON.stringify({phrase,issued:now}),{mode:0o600,flag:"wx"});
  try{renameSync(temporary,target);}catch(e){unlinkSync(temporary);throw e;}
  return phrase;
}

export function selfNote(payload:unknown,self:ReadonlySet<string>) {
  const event=obj(payload);
  if(event.method!=="receive"||event.jsonrpc!=="2.0")return;
  const params=obj(event.params), env=obj(obj(params.result).envelope??params.envelope);
  const sender=aci(env.sourceUuid);
  if(!sender||!self.has(sender))return;
  let data:Record<string,unknown>;
  if(env.syncMessage) {
    const sent=obj(obj(env.syncMessage).sentMessage);
    if(aci(sent.destinationUuid)!==sender||sent.editMessage||sent.groupInfo)return;
    data=sent;
  } else {
    data=obj(env.dataMessage);
    if(data.groupInfo)return;
  }
  if(typeof data.message!=="string"||!marker.test(data.message)||typeof data.timestamp!=="number")return;
  return {phrase:data.message,timestamp:data.timestamp};
}

export function consumeWatchTest(socket:string,payload:unknown,self:ReadonlySet<string>,now=Date.now()) {
  // Do not touch the marker for ordinary outgoing sync events or incoming chats.
  const note=selfNote(payload,self);
  if(!note)return;
  const target=file(socket);
  let expected:Record<string,unknown>;
  try{expected=obj(JSON.parse(readFileSync(target,"utf8")));}catch{return;}
  if(typeof expected.issued!=="number"||now<expected.issued||now-expected.issued>MAX_AGE||
     note.timestamp<expected.issued-5000||note.timestamp>now+5000||note.phrase!==expected.phrase)return;
  try{unlinkSync(target);}catch{return;}
  return {key:"watch-test:"+expected.issued,title:"SignalBot watcher test",text:"The watcher received your Note to Self."};
}
