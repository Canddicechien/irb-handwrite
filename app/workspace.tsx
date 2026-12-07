'use client';
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import QRCode from 'qrcode';

declare const __IRB_SHARE_ORIGIN__: string;

type Point={x:number,y:number};
type Stroke={id:string,page:number,width:number,color:string,points:Point[]};
type Session={id:string,documentId:string,title:string,pageCount:number,caseNumber:string,revision:number,status:string,savedAt:string|null,expiresAt:string,strokes:Stroke[],fileNumber:string|null,signerName:string|null,fileName:string|null,token?:string};
// Mirrors the server's cleanName: the name becomes part of the saved file's name.
const cleanName=(v:string)=>v.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'').trim().slice(0,40);
type Region={page:number,y:number,label:string};
// A two-finger gesture bumps seq so any stroke started by its first finger is dropped instead of saved.
// Once a pen has written, fingers no longer write (palm rejection) and a resting palm cannot start a pinch mid-stroke.
type Gesture={current:{active:boolean,seq:number,pen:boolean,penDown:boolean}};
const fmtDate=(d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(d).split('-');
const STROKE_POINTS=1.6,MAX_ZOOM=800;
// iOS Safari blanks canvases over ~16.7M pixels, so very large zooms render slightly softer instead.
const pixelRatio=(w:number,h:number)=>Math.min(window.devicePixelRatio||1,2,Math.sqrt(16e6/(w*h)));
// Safari cannot `for await` over a ReadableStream, which pdf.js's getTextContent does (even in its
// legacy build); without this, finding the 「簽名：」 spots fails with "undefined is not a function".
function polyfillStreamIteration(){
  const proto=ReadableStream.prototype as any;if(proto[Symbol.asyncIterator])return;
  proto[Symbol.asyncIterator]=async function*(){const reader=this.getReader();try{for(;;){const {done,value}=await reader.read();if(done)return;yield value;}}finally{reader.releaseLock();}};
}
const isIOS=()=>/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
// LINE opens a link in the phone's default browser when this query parameter is present.
const externalUrl=()=>{const u=new URL(location.href);u.searchParams.set('openExternalBrowser','1');return u.toString();};
// Draws a stroke, or only its points from index `from` onward so a live stroke grows without a full redraw.
function trace(ctx:CanvasRenderingContext2D,s:Stroke,from=0){
  const c=ctx.canvas;ctx.strokeStyle=s.color;ctx.fillStyle=s.color;ctx.lineWidth=s.width*c.width;ctx.lineCap='round';ctx.lineJoin='round';ctx.beginPath();
  if(s.points.length===1){ctx.arc(s.points[0].x*c.width,s.points[0].y*c.height,ctx.lineWidth/2,0,2*Math.PI);ctx.fill();return;}
  s.points.slice(Math.max(0,from-1)).forEach((p,i)=>i?ctx.lineTo(p.x*c.width,p.y*c.height):ctx.moveTo(p.x*c.width,p.y*c.height));ctx.stroke();
}

function PdfPage({pdf,page,width,writing,strokes,onStroke,gesture}:{pdf:any,page:number,width:number,writing:boolean,strokes:Stroke[],onStroke:(s:Stroke)=>void,gesture:Gesture}){
  const box=useRef<HTMLDivElement>(null),base=useRef<HTMLCanvasElement>(null),ink=useRef<HTMLCanvasElement>(null),active=useRef<Stroke|null>(null),strokeSeq=useRef(0),strokeType=useRef('');
  const [geometry,setGeometry]=useState({width:595.32,height:841.92}),[ready,setReady]=useState(false),[error,setError]=useState(''),[visible,setVisible]=useState(false);
  const height=width*geometry.height/geometry.width;
  useEffect(()=>{const node=box.current;if(!node)return;const observer=new IntersectionObserver(entries=>setVisible(entries[0].isIntersecting),{root:node.closest('.document-area'),rootMargin:'600px'});observer.observe(node);return()=>observer.disconnect();},[]);
  useEffect(()=>{let cancelled=false;pdf.getPage(page).then((p:any)=>{if(!cancelled){const v=p.getViewport({scale:1});setGeometry({width:v.width,height:v.height});}});return()=>{cancelled=true;};},[pdf,page]);
  // Re-renders (after zoom) draw off-screen and swap in, so the old page stays visible and writable meanwhile.
  useEffect(()=>{if(!visible)return;let task:any,cancelled=false;if(!base.current?.dataset.drawn)setReady(false);setError('');pdf.getPage(page).then((p:any)=>{if(cancelled||!base.current)return;const v=p.getViewport({scale:width/geometry.width*pixelRatio(width,height)}),off=document.createElement('canvas');off.width=v.width;off.height=v.height;task=p.render({canvasContext:off.getContext('2d'),canvas:off,viewport:v});return task.promise.then(()=>{const c=base.current;if(cancelled||!c)return;c.width=off.width;c.height=off.height;c.getContext('2d')!.drawImage(off,0,0);c.dataset.drawn='1';});}).then(()=>{if(!cancelled)setReady(true);}).catch((e:any)=>{if(!cancelled&&e?.name!=='RenderingCancelledException')setError('這一頁無法顯示。');});return()=>{cancelled=true;task?.cancel();};},[pdf,page,width,geometry.width,visible]);
  const paint=useCallback(()=>{
    const c=ink.current;if(!c)return;const ratio=pixelRatio(width,height),w=Math.round(width*ratio),h=Math.round(height*ratio);if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
    const ctx=c.getContext('2d')!;ctx.clearRect(0,0,w,h);for(const s of [...strokes,...(active.current?[active.current]:[])])trace(ctx,s);
  },[strokes,width,height]);
  useEffect(()=>{if(visible)paint();},[paint,ready,visible]);
  // iOS shows its text magnifier on touch-and-hold unless touchstart's default action is cancelled;
  // pointer events and CSS alone do not stop it. Pinch still works: the touch events keep propagating.
  useEffect(()=>{const c=ink.current;if(!c)return;const hold=(e:TouchEvent)=>{if(c.classList.contains('writing')&&e.cancelable)e.preventDefault();};c.addEventListener('touchstart',hold,{passive:false});return()=>c.removeEventListener('touchstart',hold);},[visible]);
  function position(e:{clientX:number,clientY:number},b:DOMRect):Point{return{x:Math.max(0,Math.min(1,(e.clientX-b.left)/b.width)),y:Math.max(0,Math.min(1,(e.clientY-b.top)/b.height))};}
  const interrupted=()=>strokeType.current==='touch'&&(gesture.current.active||gesture.current.seq!==strokeSeq.current);
  function start(e:React.PointerEvent<HTMLCanvasElement>){
    const touch=e.pointerType==='touch';if(!writing||!ready||e.button>0||!e.isPrimary||active.current||(touch&&(gesture.current.active||gesture.current.pen)))return;
    e.preventDefault();try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}strokeSeq.current=gesture.current.seq;strokeType.current=e.pointerType;if(e.pointerType==='pen')gesture.current.pen=gesture.current.penDown=true;
    active.current={id:crypto.randomUUID(),page,width:STROKE_POINTS/geometry.width,color:'#203647',points:[position(e,e.currentTarget.getBoundingClientRect())]};paint();
  }
  function move(e:React.PointerEvent<HTMLCanvasElement>){
    const s=active.current;if(!s)return;e.preventDefault();if(interrupted()){active.current=null;paint();return;}
    // Coalesced events keep the points the browser batched between frames, so fast signatures stay smooth.
    const b=e.currentTarget.getBoundingClientRect(),from=s.points.length,batch=e.nativeEvent.getCoalescedEvents?.();for(const v of batch?.length?batch:[e.nativeEvent])s.points.push(position(v,b));
    const ctx=ink.current?.getContext('2d');if(ctx)trace(ctx,s,from);
  }
  function end(e:React.PointerEvent<HTMLCanvasElement>){if(!active.current)return;const s=active.current;active.current=null;if(strokeType.current==='pen')gesture.current.penDown=false;if(interrupted())paint();else onStroke(s);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}
  return <div className="pdf-page" ref={box} data-page={page} style={{width,height}}>
    {visible&&<>
    <canvas ref={base} className="pdf-base" aria-label={`PDF 第 ${page} 頁`}/>
    <canvas ref={ink} className={`ink-canvas ${writing&&ready?'writing':''}`} data-testid={`ink-${page}`} aria-label={`第 ${page} 頁手寫區`} onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end}/>
    {!ready&&<div className="page-message">{error||'載入 PDF…'}</div>}</>}
  </div>;
}

export default function Workspace({token:initialToken}:{token?:string}){
  const [pdf,setPdf]=useState<any>(null),[title,setTitle]=useState('IRB簽名範例.pdf'),[pageCount,setPageCount]=useState(0),[page,setPage]=useState(1);
  const [strokes,setStrokes]=useState<Stroke[]>([]),[undo,setUndo]=useState<Stroke[][]>([]),[mode,setMode]=useState('browse'),[zoom,setZoom]=useState(100),[paneWidth,setPaneWidth]=useState(800);
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(''),[error,setError]=useState(''),[dirty,setDirty]=useState(false),[session,setSession]=useState<Session|null>(null),[regions,setRegions]=useState<Region[]>([]),[date,setDate]=useState(['----','--','--']),[needsLogin,setNeedsLogin]=useState(false);
  const [showQr,setShowQr]=useState(false),[shareUrl,setShareUrl]=useState(''),[qr,setQr]=useState(''),[copied,setCopied]=useState(false),[focusRequest,setFocusRequest]=useState(0),[showSaved,setShowSaved]=useState(false),[shareExpires,setShareExpires]=useState(''),[askName,setAskName]=useState(false),[nameDraft,setNameDraft]=useState('');
  const area=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),sourceFile=useRef<File|null>(null),docId=useRef<string|null>(null),sessionRef=useRef<Session|null>(null),authToken=useRef(initialToken||''),saveKey=useRef<string|null>(null),saveKeyName=useRef(''),loadNumber=useRef(0),focus=useRef<Region|null>(null);
  const anchor=useRef<{page:number,x:number,y:number,sx?:number,sy?:number}|null>(null),scrollFrame=useRef(0),pdfCopy=useRef<{key:string,file:File}|null>(null);
  const [browser,setBrowser]=useState<{inApp:string,ios:boolean}>({inApp:'',ios:false});
  useEffect(()=>{const ua=navigator.userAgent;setBrowser({inApp:/\bLine\//i.test(ua)?'LINE':/FBAN|FBAV|FB_IAB/.test(ua)?'Facebook':/Instagram/.test(ua)?'Instagram':'',ios:isIOS()});},[]);
  const pages=useRef<HTMLDivElement>(null),zoomRef=useRef(zoom),gesture=useRef({active:false,seq:0,pen:false,penDown:false});
  zoomRef.current=zoom;
  function restoreAnchor(el:HTMLDivElement){const a=anchor.current;anchor.current=null;const sheet=a&&el.querySelector<HTMLElement>(`[data-page="${a.page}"]`);if(!a||!sheet)return;el.scrollTop=sheet.offsetTop+a.y*sheet.offsetHeight-(a.sy??el.clientHeight/2);el.scrollLeft=a.x*sheet.offsetWidth-(a.sx??el.clientWidth/2);}
  function rememberPosition(){const el=area.current;if(!el)return;const sheets=[...el.querySelectorAll<HTMLElement>('.pdf-page')],center=el.scrollTop+el.clientHeight/2;const sheet=sheets.find(s=>s.offsetTop+s.offsetHeight>center)||sheets.at(-1);if(!sheet)return;anchor.current={page:Number(sheet.dataset.page),x:(el.scrollLeft+el.clientWidth/2)/sheet.offsetWidth,y:(center-sheet.offsetTop)/sheet.offsetHeight};}
  function trackPage(){cancelAnimationFrame(scrollFrame.current);scrollFrame.current=requestAnimationFrame(()=>{const el=area.current;if(!el)return;const center=el.scrollTop+el.clientHeight/2,sheets=[...el.querySelectorAll<HTMLElement>('.pdf-page')];const sheet=sheets.find(s=>s.offsetTop+s.offsetHeight>center)||sheets.at(-1);if(sheet)setPage(Number(sheet.dataset.page));});}
  const setCurrent=(s:Session|null)=>{sessionRef.current=s;setSession(s);};
  const api=useCallback(async(path:string,options:RequestInit={})=>{const h=new Headers(options.headers);if(authToken.current)h.set('Authorization',`Bearer ${authToken.current}`);const r=await fetch('/api/'+path,{...options,headers:h});if(!r.ok){let message='無法完成操作，請稍後再試。';try{message=((await r.json()) as any).error||message;}catch{}if(r.status===401)setNeedsLogin(true);throw new Error(message);}return r;},[]);
  const post=async(path:string,data:any):Promise<any>=>(await api(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})).json();
  useEffect(()=>{const update=()=>setDate(fmtDate(new Date()));update();const t=setInterval(update,30000);return()=>clearInterval(t);},[]);
  useEffect(()=>{const el=area.current;if(!el)return;const observer=new ResizeObserver(v=>{rememberPosition();setPaneWidth(v[0].contentRect.width);});observer.observe(el);return()=>{observer.disconnect();cancelAnimationFrame(scrollFrame.current);};},[]);
  useEffect(()=>{
    // Two-finger pinch zooms and pans the PDF: previewed with a CSS transform, then committed as zoom on release.
    const el=area.current;if(!el)return;
    let pinch:{distance:number,zoom:number,mid:{x:number,y:number},last:{x:number,y:number},origin:{x:number,y:number},scale:number}|null=null;
    // Apple Pencil also produces touch events; only fingers count toward a pinch.
    const fingers=(t:TouchList)=>[...t].filter(v=>(v as Touch&{touchType?:string}).touchType!=='stylus');
    const read=(t:Touch[])=>({distance:Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY)||1,mid:{x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2}});
    function begin(e:TouchEvent){const sheet=pages.current,f=fingers(e.touches);if(f.length<2||pinch||gesture.current.penDown||!el||!sheet)return;gesture.current={...gesture.current,active:true,seq:gesture.current.seq+1};const r=el.getBoundingClientRect(),{distance,mid}=read(f);pinch={distance,zoom:zoomRef.current,mid,last:mid,origin:{x:mid.x-r.left+el.scrollLeft-sheet.offsetLeft,y:mid.y-r.top+el.scrollTop-sheet.offsetTop},scale:1};sheet.style.transformOrigin=`${pinch.origin.x}px ${pinch.origin.y}px`;}
    function update(e:TouchEvent){const sheet=pages.current,f=fingers(e.touches);if(!pinch||!sheet||f.length<2)return;if(e.cancelable)e.preventDefault();const {distance,mid}=read(f);pinch.scale=Math.max(50,Math.min(MAX_ZOOM,pinch.zoom*distance/pinch.distance))/pinch.zoom;pinch.last=mid;sheet.style.transform=`translate(${mid.x-pinch.mid.x}px,${mid.y-pinch.mid.y}px) scale(${pinch.scale})`;}
    function finish(e:TouchEvent){
      const sheet=pages.current,p=pinch;if(!p||!el||!sheet||fingers(e.touches).length>=2)return;pinch=null;gesture.current={...gesture.current,active:false};
      const next=Math.round(p.zoom*p.scale),shift={x:p.last.x-p.mid.x,y:p.last.y-p.mid.y};
      if(next===p.zoom){sheet.style.transform='';el.scrollLeft-=shift.x;el.scrollTop-=shift.y;return;}
      // Keep the PDF point under the fingers in place; the transform is cleared once the new zoom has rendered.
      const r=el.getBoundingClientRect(),s=next/p.zoom,x=p.origin.x+(p.last.x-r.left+el.scrollLeft-sheet.offsetLeft-p.origin.x-shift.x)/s+sheet.offsetLeft,y=p.origin.y+(p.last.y-r.top+el.scrollTop-sheet.offsetTop-p.origin.y-shift.y)/s+sheet.offsetTop;
      const sheets=[...el.querySelectorAll<HTMLElement>('.pdf-page')],target=sheets.find(v=>v.offsetTop+v.offsetHeight>y)||sheets.at(-1);
      anchor.current=target?{page:Number(target.dataset.page),x:x/target.offsetWidth,y:(y-target.offsetTop)/target.offsetHeight,sx:p.last.x-r.left,sy:p.last.y-r.top}:null;
      setZoom(next);
    }
    const block=(e:Event)=>e.preventDefault();
    // Safari ignores user-scalable=no, so block its page zoom gesture everywhere (header and toolbar included).
    el.addEventListener('touchstart',begin,{passive:true});el.addEventListener('touchmove',update,{passive:false});el.addEventListener('touchend',finish);el.addEventListener('touchcancel',finish);document.addEventListener('gesturestart',block);
    return()=>{el.removeEventListener('touchstart',begin);el.removeEventListener('touchmove',update);el.removeEventListener('touchend',finish);el.removeEventListener('touchcancel',finish);document.removeEventListener('gesturestart',block);};
  },[]);
  useEffect(()=>{const fn=(e:BeforeUnloadEvent)=>{if(dirty){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',fn);return()=>window.removeEventListener('beforeunload',fn);},[dirty]);
  async function loadPdf(file:File,ink:Stroke[]=[]){
    const n=++loadNumber.current;setLoading(true);setError('');
    try{
      // The legacy build polyfills newer APIs older iPhones lack; streams still need the shim below.
      polyfillStreamIteration();const lib=await import('pdfjs-dist/legacy/build/pdf.mjs');lib.GlobalWorkerOptions.workerSrc='/pdfjs/pdf.worker.min.mjs';
      const document=await lib.getDocument({data:new Uint8Array(await file.arrayBuffer()),cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/'}).promise;
      if(n!==loadNumber.current){document.loadingTask.destroy();return;}
      if(document.numPages>80){document.loadingTask.destroy();throw new Error('請使用 80 頁以內的 PDF。');}
      setPdf((old:any)=>{old?.loadingTask.destroy();return document;});setPageCount(document.numPages);setTitle(file.name);sourceFile.current=file;setStrokes(ink);setUndo([]);setPage(1);setZoom(100);setDirty(false);saveKey.current=null;setRegions([]);
      const locations:Region[]=[];
      for(let i=1;i<=document.numPages;i++){
        if(n!==loadNumber.current)break;
        const p=await document.getPage(i),content=await p.getTextContent(),v=p.getViewport({scale:1});
        for(const item of content.items as any[]){if(/簽名[：:]/.test(item.str)){const point=v.convertToViewportPoint(item.transform[4],item.transform[5]);locations.push({page:i,y:point[1]/v.height,label:item.str.split(/[：:]/)[0].trim().slice(-12)||`第 ${i} 頁簽名`});}}
      }
      if(n===loadNumber.current)setRegions(locations.slice(0,16));
    }catch(e:any){if(n===loadNumber.current)setError(e.message?.includes('password')?'這份 PDF 有密碼保護，請先解除保護再上傳。':e.message||'PDF 無法開啟。');}
    finally{if(n===loadNumber.current)setLoading(false);}
  }
  useEffect(()=>{let done=false;(async()=>{
    try{
      if(initialToken){const s=await(await api('resolve/'+initialToken)).json() as Session;if(done)return;docId.current=s.documentId;setCurrent(s);const r=await api(`sessions/${s.id}/source`);await loadPdf(new File([await r.blob()],s.title,{type:'application/pdf'}),s.strokes);}
      else{
        // public/example.pdf is optional (not in the repository); without it the page simply asks for a PDF.
        const r=await fetch('/example.pdf');if(!r.ok||!(r.headers.get('content-type')||'').includes('pdf')){if(!done){setTitle('尚未選擇 PDF');setLoading(false);}return;}
        await loadPdf(new File([await r.blob()],'IRB簽名範例.pdf',{type:'application/pdf'}));}
    }catch(e:any){if(!done){setError(e.message);setLoading(false);}}
  })();return()=>{done=true;};},[initialToken,api]);
  const pageWidth=Math.max(240,Math.min(900,paneWidth-16))*zoom/100;
  useLayoutEffect(()=>{const el=area.current,sheet=pages.current;if(!el||!sheet?.style.transform)return;sheet.style.transform='';restoreAnchor(el);},[pageWidth]);
  useEffect(()=>{const t=setTimeout(()=>{const el=area.current;if(!el)return;if(focus.current){const sheet=el.querySelector<HTMLElement>(`[data-page="${focus.current.page}"]`);if(sheet){el.scrollTop=sheet.offsetTop+Math.max(0,focus.current.y-.12)*sheet.offsetHeight;el.scrollLeft=Math.max(0,(sheet.offsetWidth-el.clientWidth)/2);}focus.current=null;}else restoreAnchor(el);trackPage();},100);return()=>clearTimeout(t);},[pageWidth,pdf,focusRequest]);
  function mutate(next:Stroke[]){setUndo(v=>[...v.slice(-39),strokes]);setStrokes(next);setDirty(true);saveKey.current=null;}
  function undoInk(){if(!undo.length)return;setStrokes(undo[undo.length-1]);setUndo(v=>v.slice(0,-1));setDirty(true);saveKey.current=null;}
  function changeZoom(next:number){rememberPosition();setZoom(next);}
  function locate(index:string){const r=regions[Number(index)];if(!r)return;focus.current=r;anchor.current=null;setPage(r.page);setZoom(paneWidth<600?200:150);setFocusRequest(v=>v+1);}
  async function ensureDocument(){if(!sourceFile.current)throw new Error('請先開啟 PDF。');if(!docId.current){const f=new FormData();f.set('file',sourceFile.current);const d=await(await api('documents',{method:'POST',body:f})).json() as {id:string};docId.current=d.id;}return docId.current;}
  async function ensureSession(){if(sessionRef.current)return sessionRef.current;const s=await post('sessions',{documentId:await ensureDocument()});setCurrent(s);authToken.current=s.token||'';return s as Session;}
  // The signed PDF is fetched ahead of time so 下載 PDF can hand it over inside the tap itself;
  // phones (iOS Safari especially) ignore downloads started after an await.
  async function fetchCopy(){
    const s=sessionRef.current;if(!s?.fileNumber)return null;const key=`${s.fileNumber}@${s.revision}`;if(pdfCopy.current?.key===key)return pdfCopy.current.file;
    const r=await api(`sessions/${s.id}/download`),file=new File([await r.blob()],(s.fileName||s.fileNumber)+'.pdf',{type:'application/pdf'});pdfCopy.current={key,file};return file;
  }
  useEffect(()=>{if(session?.fileNumber&&!dirty)fetchCopy().catch(()=>{});},[session?.fileNumber,session?.revision,dirty]);
  function link(file:File){const url=URL.createObjectURL(file),a=document.createElement('a');a.href=url;a.download=file.name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  // iOS saves through the share sheet (「儲存到檔案」); elsewhere a download link lands in Downloads.
  function deliver(file:File){if(isIOS()&&navigator.canShare?.({files:[file]})){navigator.share({files:[file]}).catch((e:any)=>{if(e?.name!=='AbortError')link(file);});return;}link(file);}
  async function download(){
    const s=sessionRef.current;if(!s)return;setError('');
    const ready=pdfCopy.current?.key===`${s.fileNumber}@${s.revision}`?pdfCopy.current.file:null;if(ready){deliver(ready);return;}
    try{const file=await fetchCopy();if(file)deliver(file);}catch(e:any){setError(e.message||'無法下載，請稍後再試。');}
  }
  // Saving only stores the signed copy on the server; downloading is a separate, optional step
  // because in-app browsers (LINE, Facebook) often block downloads.
  async function save(name:string){
    setError('');setBusy('送出中…');
    try{
      let s=await ensureSession();
      if(dirty||!s.fileNumber||name!==s.signerName){
        // A retry reuses its request key only for the same name, so a corrected name is never answered with the old save.
        if(saveKeyName.current!==name){saveKey.current=null;saveKeyName.current=name;}
        saveKey.current||=crypto.randomUUID();s=await post(`sessions/${s.id}/save`,{requestKey:saveKey.current,revision:s.revision,strokes,signerName:name});setCurrent(s);setDirty(false);saveKey.current=null;
      }
      setShowSaved(true);
    }
    catch(e:any){setError(e.message);if(sessionRef.current){try{const fresh=await(await api('sessions/'+sessionRef.current.id)).json() as Session;if(fresh.status==='failed'){setCurrent(fresh);saveKey.current=null;}}catch{}}}finally{setBusy('');}
  }
  async function createQr(){
    setError('');setBusy('建立中…');
    try{const l=await post('links',{documentId:await ensureDocument()}),url=(__IRB_SHARE_ORIGIN__||location.origin)+'/join/'+l.token;setShareUrl(url);setShareExpires(fmtDate(new Date(l.expiresAt)).join('/'));setQr(await QRCode.toDataURL(url,{width:280,margin:2,color:{dark:'#000000',light:'#ffffff'}}));setCopied(false);setShowQr(true);}catch(e:any){setError(e.message);}finally{setBusy('');}
  }
  async function upload(file?:File){if(!file)return;if(file.size>12*1024*1024){setError('請選擇 12 MB 以內的 PDF。');return;}if(dirty&&!confirm('筆跡尚未送出，確定換一份 PDF？'))return;docId.current=null;authToken.current='';setCurrent(null);focus.current=null;await loadPdf(file);}
  const pending=!!busy||loading;
  // 清除 targets the page written on last, not the page under the scroll center, which may be a different page.
  const clearPage=strokes.at(-1)?.page;
  const status=busy||(dirty?'尚未送出':session?.fileNumber?`已送出：${session.fileName||session.fileNumber}`:'');
  const hint=mode==='write'?'單指書寫，雙指可移動、縮放':'按「手寫」開始簽名，雙指可縮放';
  return <main className="signing-page">
    <header className="document-header">
      <div className="file-row"><span className="filename" title={title}>{title}</span>{!initialToken&&<div className="setup-controls"><input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={e=>{upload(e.target.files?.[0]);e.target.value='';}}/><button onClick={()=>input.current?.click()} disabled={pending}>選擇 PDF</button><button onClick={createQr} disabled={pending||!pdf}>產生 QR Code</button></div>}</div>
      <div className="date-row"><span className="date-hint">今天：{date[0]} 年 {date[1]} 月 {date[2]} 日</span>{!!regions.length&&<select aria-label="前往簽名位置" value="" onChange={e=>locate(e.target.value)}><option value="" disabled>前往簽名位置</option>{regions.map((r,i)=><option value={i} key={i}>第 {r.page} 頁 · {r.label}</option>)}</select>}</div>
    </header>
    {error&&<div className="error-message" role="alert">{error}{needsLogin&&<a href="/signin-with-chatgpt?return_to=/" target="_top">登入</a>}</div>}
    <div className="document-area" ref={area} onScroll={trackPage} aria-label="PDF 文件" style={{touchAction:'pan-x pan-y'}}>
      {pdf?<div className="pdf-pages" ref={pages}>{Array.from({length:pageCount},(_,i)=><PdfPage key={`${title}-${i+1}`} pdf={pdf} page={i+1} width={pageWidth} writing={mode==='write'&&!pending} strokes={strokes.filter(s=>s.page===i+1)} gesture={gesture} onStroke={s=>{setPage(s.page);mutate([...strokes,s]);}}/>)}</div>:<div className="empty-message">{loading?'載入 PDF…':initialToken?'無法開啟文件':'請選擇 PDF'}</div>}
    </div>
    <footer className="controls">
      <div className="status-row"><span className={status?'save-status':'save-status hint'} aria-live="polite">{status||hint}</span>{session?.fileNumber&&!dirty&&<button className="download-again" onClick={download} disabled={pending}>下載 PDF</button>}</div>
      <div className="tools"><div className="mode-buttons"><button aria-pressed={mode==='write'} onClick={()=>setMode('write')}>手寫</button><button aria-pressed={mode==='browse'} onClick={()=>setMode('browse')}>瀏覽</button></div><div className="zoom-buttons"><button aria-label="縮小" disabled={zoom<=50} onClick={()=>changeZoom(Math.max(50,zoom-25))}>−</button><button className="zoom-value" aria-label="符合頁寬" onClick={()=>changeZoom(100)}>{zoom}%</button><button aria-label="放大" disabled={zoom>=MAX_ZOOM} onClick={()=>changeZoom(Math.min(MAX_ZOOM,zoom+25))}>＋</button></div><button aria-label="復原上一筆" onClick={undoInk} disabled={!undo.length||pending}>復原</button><button aria-label={clearPage?`清除第 ${clearPage} 頁筆跡`:'清除筆跡'} onClick={()=>mutate(strokes.filter(s=>s.page!==clearPage))} disabled={!clearPage||pending}>清除</button><button className="save-button" onClick={()=>{setNameDraft(session?.signerName||nameDraft);setAskName(true);}} disabled={pending||!pdf}>{busy||'送出'}</button></div>
    </footer>
    {askName&&<div className="dialog-backdrop" onClick={e=>{if(e.target===e.currentTarget)setAskName(false);}}><form className="qr-dialog name-dialog" role="dialog" aria-modal="true" aria-labelledby="name-title" onSubmit={e=>{e.preventDefault();const name=cleanName(nameDraft);if(!name)return;setAskName(false);save(name);}}><h2 id="name-title">請輸入姓名</h2><p className="name-warning" role="note"><span className="warning-lead">送出前請確認：</span>同意書上的姓名、日期都填寫了嗎？</p><input aria-label="姓名" value={nameDraft} maxLength={40} autoFocus autoComplete="name" enterKeyHint="done" placeholder="請輸入姓名" onChange={e=>setNameDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&(e.nativeEvent.isComposing||e.keyCode===229))e.preventDefault();}}/><div><button type="submit" className="save-button" disabled={!cleanName(nameDraft)}>確認送出</button><button type="button" onClick={()=>setAskName(false)}>取消</button></div></form></div>}
    {showSaved&&session?.fileNumber&&<div className="dialog-backdrop" onClick={e=>{if(e.target===e.currentTarget)setShowSaved(false);}}><section className="qr-dialog saved-dialog" role="dialog" aria-modal="true" aria-labelledby="saved-title"><h2 id="saved-title">已送出</h2><p>{initialToken?'簽名已送出，可以直接關閉此頁面。':'簽名已送出。'}</p><p className="file-number">檔名：{session.fileName||session.fileNumber}.pdf</p>{initialToken&&(browser.inApp?<p className="saved-note">你正在 {browser.inApp} 裡開啟，可能無法下載。需要副本時，請{browser.inApp==='LINE'?'按「用瀏覽器開啟」':'按右上角「⋯」選「在瀏覽器中開啟」'}，再按「下載 PDF」。</p>:<p className="saved-note">如需自己留存副本，請按「下載 PDF」{browser.ios?'，再選「儲存到檔案」':'，檔案會存到「下載」資料夾'}。</p>)}<div>{initialToken&&browser.inApp==='LINE'&&<a className="button-link" href={externalUrl()}>用瀏覽器開啟</a>}<button onClick={download}>下載 PDF</button><button onClick={()=>setShowSaved(false)}>關閉</button></div></section></div>}
    {showQr&&<div className="dialog-backdrop" onClick={e=>{if(e.target===e.currentTarget)setShowQr(false);}}><section className="qr-dialog" role="dialog" aria-modal="true" aria-labelledby="qr-title"><h2 id="qr-title">填寫 QR Code</h2><img src={qr} alt="填寫連結 QR Code"/><p className="qr-note">同一個 QR Code 可重複使用，每次掃描都會開一份新的空白同意書。有效至 {shareExpires}。</p><a className="share-url" href={shareUrl}>{shareUrl}</a><div><button onClick={async()=>{try{await navigator.clipboard.writeText(shareUrl);setCopied(true);}catch{setError('無法複製，請長按連結。');}}}>{copied?'已複製':'複製連結'}</button><button onClick={()=>setShowQr(false)}>關閉</button></div></section></div>}
  </main>;
}
