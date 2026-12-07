'use client';
import {useEffect,useState} from 'react';

// One request per token per page load, so React's double-run of effects in development
// cannot create two copies for a single scan.
const pending=new Map<string,Promise<string>>();
function openCopy(token:string){
  if(!pending.has(token))pending.set(token,(async()=>{
    const r=await fetch(`/api/links/${encodeURIComponent(token)}/sessions`,{method:'POST'});
    let body:any={};try{body=await r.json();}catch{}
    if(!r.ok||!body.token)throw new Error(body.error||'無法開啟新的同意書，請稍後再試。');
    return body.token as string;
  })());
  return pending.get(token)!;
}

// A scan of the shared QR Code lands here, gets its own blank copy, and is replaced by that
// copy's /sign link, so reloading keeps the same copy while scanning again starts a new one.
export default function Join({token}:{token:string}){
  const [error,setError]=useState('');
  useEffect(()=>{let done=false;openCopy(token).then(t=>{if(!done)location.replace('/sign/'+t);},(e:Error)=>{if(!done)setError(e.message);});return()=>{done=true;};},[token]);
  return <main className="signing-page"><div className="empty-message" role={error?'alert':'status'}>{error||'正在準備新的同意書…'}</div></main>;
}
