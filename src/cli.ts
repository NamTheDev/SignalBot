import { chmodSync, lstatSync, mkdirSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chooseContact, contacts, draftText, terminal } from "./contacts";
import { onlyAccount, rpc, sendText } from "./signal-rpc";
import { getLatest } from "./latest";
import { addRoute, aliasOK } from "./bridge";

const usage = 'msg send              Type a draft\nmsg get               Show the latest incoming message\nmsg route <alias>     Set up an ntfy contact\nsigmsg self [text]\nsigmsg link';
export const MAX=2000;
export function parse(args:readonly string[]) {
  const [action,...rest]=args;
  if (!action || (["help","--help","-h"].includes(action)&&!rest.length)) return {type:"help"} as const;
  if (action==="link"&&!rest.length) return {type:"link"} as const;
  if (action==="get"&&!rest.length) return {type:"get"} as const;
  if (action==="route" && rest.length===1 && aliasOK(rest[0]!)) return { type:"route", alias:rest[0]! } as const;
  if (action!=="send"&&action!=="self") throw Error("Usage: "+usage);
  const stdin=rest.length===1&&rest[0]==="--stdin";
  if(action==="send"&&rest.length)throw Error("Run msg send and type your message.");
  return {type:action, stdin, text:stdin?"":rest.join(" ")} as const;
}
export function message(text:string) {
  if(!text.trim()||text.length>MAX||text.includes("\0"))throw Error("Message must be 1–2,000 characters.");
  return text;
}
async function stdinText() {
  if(process.stdin.isTTY)throw Error("Pipe text into --stdin, or omit it to type privately.");
  let text="";
  const decoder=new TextDecoder();
  for await(const chunk of Bun.stdin.stream()){
    text+=decoder.decode(chunk,{stream:true});
    if(text.length>MAX+2)throw Error("Message must be 1–2,000 characters.");
  }
  return (text+decoder.decode()).replace(/\r?\n$/,"");
}
async function run() {
  const req=parse(process.argv.slice(2));
  if(req.type==="help"){console.log(usage);return;}
  if(req.type==="get"){
    if(!process.stdout.isTTY)throw Error("Run msg get in an interactive terminal.");
    writeSync(process.stdout.fd, (await getLatest() ?? "No recent incoming Signal message.")+"\n");
    return;
  }
  if(req.type==="route"){ await addRoute(req.alias); return; }
  if(req.type==="link"){
    if(!process.stdout.isTTY||!process.stdin.isTTY)throw Error("Open an interactive SSH session to display the QR code.");
    const home=homedir(),data=join(home,".local","state","signalbot");
    const cli=join(home,".local","opt","signal-cli-0.14.10-jvm","bin","signal-cli");
    process.umask(0o077);
    mkdirSync(data,{recursive:true,mode:0o700});
    if(!lstatSync(data).isDirectory())throw Error("Unexpected account-data location.");
    chmodSync(data,0o700);
    // Link is a local interactive operation. Do not start a second daemon.
    const env={...process.env,JAVA_HOME:join(home,".local","opt","signalbot-jre-25.0.5.1"),LC_ALL:"C.UTF-8"};
    const service=Bun.spawn(["/usr/bin/systemctl","--user","is-active","--quiet","signalbot.service"],{stdout:"ignore",stderr:"ignore"});
    if(await service.exited===0)throw Error("Signal is already running. Stop the user service before linking again.");
    const p=Bun.spawn([cli,"--data-dir",data,"link","--name","Homeserver"],{env,stdin:"inherit",stdout:"inherit",stderr:"ignore"});
    if(await p.exited!==0)throw Error("Linking failed.");
    return;
  }
  const tty=req.type==="send"||(!req.stdin&&!req.text) ? terminal() : null;
  let body:string, choice:string|undefined;
  try{
    const text=req.stdin?await stdinText():req.text||await draftText(tty!,MAX);
    if(text===null){console.log("Cancelled.");return;}
    body=message(text);
    const account=await onlyAccount(rpc);
    if(req.type==="send"){
      const list=contacts(await rpc("listContacts",{account,allRecipients:true,blocked:false}),account);
      const selected=await chooseContact(tty!,list);
      if(!selected){console.log("Cancelled.");return;}
      choice=selected.aci;
    }
    await sendText(rpc,account,body,choice);
    writeSync(process.stdout.fd, "Sent.\n");
  } finally {tty?.close();}
}
if(import.meta.main){
  let code=0;
  try{await run();}
  catch(e){writeSync(process.stderr.fd,(e instanceof Error?e.message:"Signal command failed.")+"\n");code=1;}
  finally { process.stdin.pause(); }
  process.exit(code);
}
