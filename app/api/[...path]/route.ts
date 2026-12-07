import {env} from 'cloudflare:workers';
import {PDFDocument, rgb, LineCapStyle, LineJoinStyle, pushGraphicsState, popGraphicsState, setStrokingColor, setLineWidth, setLineCap, setLineJoin, moveTo, lineTo, stroke} from 'pdf-lib';
export const dynamic='force-dynamic';
type Row=Record<string,any>;
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
function fail(message:string,status=400):never{throw Object.assign(new Error(message),{status});}
const db=()=>{if(!env.DB)fail('資料庫尚未就緒，請稍後再試。',503);return env.DB!;};
const bucket=()=>{if(!env.BUCKET)fail('檔案空間尚未就緒，請稍後再試。',503);return env.BUCKET!;};
const now=()=>new Date().toISOString();
const uuid=()=>crypto.randomUUID();
async function hash(data:BufferSource|string){const bytes=typeof data==='string'?new TextEncoder().encode(data):data;return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');}
function owner(r:Request){return r.headers.get('oai-authenticated-user-id');}
function requireOwner(r:Request){return owner(r)||fail('請先登入，再建立或管理文件。',401);}
const SESSION_DAYS=7,LINK_DAYS=90;
async function createSession(uid:string,documentId:string){
  const id=uuid(),token=uuid()+uuid(),at=now(),expires=new Date(Date.now()+SESSION_DAYS*86400000).toISOString();
  await db().prepare('INSERT INTO writing_sessions(id,owner_id,document_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)').bind(id,uid,documentId,await hash(token),expires,at).run();
  return {id,token};
}
// Names go into filenames, so drop characters Windows/macOS reject and cap the length.
const cleanName=(v:unknown)=>typeof v==='string'?v.replace(/[\\/:*?"<>|\u0000-\u001f]/g,'').trim().slice(0,40):'';
const signedName=(s:Row)=>s.signer_name&&s.signer_serial?`${s.signer_name}_${String(s.signer_serial).padStart(3,'0')}`:null;
function number(prefix:string,row:Row){const d=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(row.created_at)).replaceAll('-','');return `${prefix}-${d}-${String(row.serial).padStart(6,'0')}`;}
async function session(r:Request,id:string,linkToken?:string){
  const row=await db().prepare('SELECT s.*, d.title,d.page_count,d.source_file_id FROM writing_sessions s JOIN documents d ON d.id=s.document_id WHERE s.id=?').bind(id).first<Row>();
  if(!row)fail('找不到這份填寫副本。',404);
  if(owner(r)===row.owner_id)return row;
  const raw=linkToken||r.headers.get('Authorization')?.replace(/^Bearer /,'');
  if(!raw||await hash(raw)!==row.token_hash)fail('這個連結無法存取文件。',403);
  if(row.expires_at<now())fail('填寫連結已到期，請聯絡提供文件的人員。',410);
  return row;
}
async function metadata(s:Row){
  const ink=await db().prepare('SELECT content FROM ink_strokes WHERE session_id=? ORDER BY revision DESC LIMIT 1').bind(s.id).first<Row>();
  const file=s.output_file_id?await db().prepare('SELECT * FROM files WHERE id=?').bind(s.output_file_id).first<Row>():null;
  return {id:s.id,documentId:s.document_id,title:s.title,pageCount:s.page_count,caseNumber:number('CONS',s),revision:s.revision,status:s.status,savedAt:s.saved_at,expiresAt:s.expires_at,strokes:ink?JSON.parse(ink.content):[],fileNumber:file?number('FILE',file):null,signerName:s.signer_name??null,fileName:file?signedName(s):null};
}
async function fileResponse(id:string,download=false,name:string|null=null){
  const file=await db().prepare('SELECT * FROM files WHERE id=?').bind(id).first<Row>();
  if(!file)fail('檔案不存在。',404);
  const obj=await bucket().get(file.storage_key);if(!obj)fail('檔案暫時無法讀取。',503);
  return new Response(obj.body,{headers:{'Content-Type':'application/pdf','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':`${download?'attachment':'inline'}; filename="${number('FILE',file)}.pdf"; filename*=UTF-8''${encodeURIComponent(download?(name||number('FILE',file))+'.pdf':file.filename)}`}});
}
function validateInk(v:unknown,pageCount:number){
  if(!Array.isArray(v)||v.length>3000)fail('筆跡數量過多，請分次填寫。');
  let points=0;
  for(const s of v){
    if(!s||typeof s!=='object')fail('筆跡格式不正確。');
    if(!Number.isInteger(s.page)||s.page<1||s.page>pageCount||!Number.isFinite(s.width)||s.width<0.0001||s.width>0.03||!['#203647','#176b72'].includes(s.color)||!Array.isArray(s.points)||!s.points.length)fail('筆跡格式不正確，請重新整理後再試。');
    points+=s.points.length;
    if(points>150000||s.points.some((p:any)=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>1||p.y<0||p.y>1))fail('筆跡超出頁面範圍或數量過多。');
  }
  return v as {id:string,page:number,width:number,color:string,points:{x:number,y:number}[]}[];
}
async function renderPdf(source:ArrayBuffer,strokes:ReturnType<typeof validateInk>){
  const pdf=await PDFDocument.load(source,{updateMetadata:false});
  const pages=pdf.getPages();
  for(const s of strokes){
    const p=pages[s.page-1], b=p.getCropBox(),rotation=((p.getRotation().angle%360)+360)%360;
    const point=(v:{x:number,y:number})=>rotation===90?{x:b.x+v.y*b.width,y:b.y+v.x*b.height}:rotation===180?{x:b.x+(1-v.x)*b.width,y:b.y+v.y*b.height}:rotation===270?{x:b.x+(1-v.y)*b.width,y:b.y+(1-v.x)*b.height}:{x:b.x+v.x*b.width,y:b.y+(1-v.y)*b.height};
    const width=s.width*([90,270].includes(rotation)?b.height:b.width);
    const c=rgb(parseInt(s.color.slice(1,3),16)/255,parseInt(s.color.slice(3,5),16)/255,parseInt(s.color.slice(5,7),16)/255);
    const pts=s.points.map(point);
    if(pts.length===1){p.drawCircle({...pts[0],size:width/2,color:c});continue;}
    p.pushOperators(pushGraphicsState(),setStrokingColor(c),setLineWidth(width),setLineCap(LineCapStyle.Round),setLineJoin(LineJoinStyle.Round),moveTo(pts[0].x,pts[0].y),...pts.slice(1).map(v=>lineTo(v.x,v.y)),stroke(),popGraphicsState());
  }
  return pdf.save();
}
async function handle(r:Request){
  const path=new URL(r.url).pathname.slice(5).split('/').filter(Boolean),method=r.method;
  if(method==='POST'&&path[0]==='documents'){
    const uid=requireOwner(r),form=await r.formData(),file=form.get('file');
    if(!(file instanceof File)||file.size>12*1024*1024||file.size<8)fail('請選擇 12 MB 以內的 PDF 檔案。');
    const bytes=await file.arrayBuffer();
    if(!new TextDecoder().decode(bytes.slice(0,5)).startsWith('%PDF-'))fail('這個檔案不是有效的 PDF。');
    let pdf:PDFDocument;try{pdf=await PDFDocument.load(bytes,{updateMetadata:false});}catch{fail('PDF 無法讀取，請確認檔案完整且沒有密碼保護。');}
    if(pdf!.getPageCount()>80)fail('第一版支援 80 頁以內的 PDF。');
    const id=uuid(),fid=uuid(),key=`originals/${fid}.pdf`,at=now();
    await bucket().put(key,bytes,{httpMetadata:{contentType:'application/pdf'}});
    try{await db().batch([
      db().prepare('INSERT INTO files(id,owner_id,kind,storage_key,filename,bytes,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(fid,uid,'source',key,file.name.slice(0,180),bytes.byteLength,await hash(bytes),at),
      db().prepare('INSERT INTO documents(id,owner_id,source_file_id,title,page_count,created_at) VALUES(?,?,?,?,?,?)').bind(id,uid,fid,file.name.slice(0,180),pdf!.getPageCount(),at),
    ]);}catch(e){await bucket().delete(key);throw e;}
    return json({id,title:file.name,pageCount:pdf!.getPageCount()});
  }
  if(method==='POST'&&path[0]==='sessions'&&!path[1]){
    const uid=requireOwner(r),body=await r.json() as any;
    const doc=await db().prepare('SELECT * FROM documents WHERE id=? AND owner_id=?').bind(body.documentId,uid).first<Row>();
    if(!doc)fail('找不到原始文件。',404);
    const {id,token}=await createSession(uid,doc.id);
    const s=await session(r,id);return json({...await metadata(s),token});
  }
  if(method==='POST'&&path[0]==='links'&&!path[1]){
    const uid=requireOwner(r),body=await r.json() as any;
    const doc=await db().prepare('SELECT * FROM documents WHERE id=? AND owner_id=?').bind(body.documentId,uid).first<Row>();
    if(!doc)fail('找不到原始文件。',404);
    const token=uuid()+uuid(),expires=new Date(Date.now()+LINK_DAYS*86400000).toISOString();
    await db().prepare('INSERT INTO share_links(id,owner_id,document_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?,?)').bind(uuid(),uid,doc.id,await hash(token),expires,now()).run();
    return json({token,expiresAt:expires});
  }
  // Scanning a shared QR Code: each request opens a new blank copy owned by the researcher who made the link.
  if(method==='POST'&&path[0]==='links'&&path[1]&&path[2]==='sessions'){
    const link=await db().prepare('SELECT * FROM share_links WHERE token_hash=?').bind(await hash(path[1])).first<Row>();
    if(!link)fail('連結不存在或已失效。',404);
    if(link.expires_at<now())fail('填寫連結已到期，請聯絡提供文件的人員。',410);
    const {token}=await createSession(link.owner_id,link.document_id);
    return json({token});
  }
  if(method==='GET'&&path[0]==='resolve'&&path[1]){
    const s=await db().prepare('SELECT id FROM writing_sessions WHERE token_hash=?').bind(await hash(path[1])).first<Row>();
    if(!s)fail('連結不存在或已失效。',404);
    return json(await metadata(await session(r,s.id,path[1])));
  }
  if(path[0]==='sessions'&&path[1]){
    const s=await session(r,path[1]);
    if(method==='GET'&&!path[2])return json(await metadata(s));
    if(method==='GET'&&path[2]==='source')return fileResponse(s.source_file_id);
    if(method==='GET'&&path[2]==='download'){if(!s.output_file_id)fail('請先送出這份文件。',404);return fileResponse(s.output_file_id,true,signedName(s));}
    if(method==='POST'&&path[2]==='save'){
      if(Number(r.headers.get('content-length')||0)>6*1024*1024)fail('筆跡資料過大。',413);
      const body=await r.json() as any;
      if(typeof body.requestKey!=='string'||body.requestKey.length<8||body.requestKey.length>80||!Number.isInteger(body.revision)||body.revision<0)fail('送出識別碼或版本不正確。');
      const ink=validateInk(body.strokes,s.page_count),signerName=cleanName(body.signerName);
      if(!signerName)fail('請輸入姓名。');
      const previous=await db().prepare('SELECT * FROM save_events WHERE session_id=? AND request_key=?').bind(s.id,body.requestKey).first<Row>();
      if(previous?.status==='saved')return json(await metadata(await session(r,s.id)));
      if(previous)fail('這次送出尚未完成，請重新載入後再試。',409);
      const claimed=await db().prepare("UPDATE writing_sessions SET revision=revision+1,status='saving' WHERE id=? AND revision=? AND status!='saving' RETURNING revision").bind(s.id,body.revision).first<Row>();
      if(!claimed)fail('文件已有新的變更，請重新載入後再送出。',409);
      const revision=claimed.revision,at=now(),eventId=uuid(),fileId=uuid(),key=`outputs/${fileId}.pdf`;
      try{
        await db().batch([
          db().prepare('INSERT INTO ink_strokes(id,session_id,revision,content,created_at) VALUES(?,?,?,?,?)').bind(uuid(),s.id,revision,JSON.stringify(ink),at),
          db().prepare('INSERT INTO save_events(id,session_id,request_key,revision,status,created_at) VALUES(?,?,?,?,?,?)').bind(eventId,s.id,body.requestKey,revision,'generating',at),
        ]);
        const original=await db().prepare('SELECT storage_key FROM files WHERE id=?').bind(s.source_file_id).first<Row>();
        const obj=original&&await bucket().get(original.storage_key);if(!obj)fail('原始檔暫時無法讀取，請稍後再試。',503);
        const output=await renderPdf(await obj.arrayBuffer(),ink);
        await bucket().put(key,output,{httpMetadata:{contentType:'application/pdf'}});
        await db().batch([
          db().prepare('INSERT INTO files(id,owner_id,session_id,kind,storage_key,filename,bytes,sha256,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(fileId,s.owner_id,s.id,'written',key,signerName+'.pdf',output.length,await hash(output as BufferSource),at),
          db().prepare("UPDATE writing_sessions SET output_file_id=?,saved_at=?,status='saved',signer_name=? WHERE id=? AND revision=?").bind(fileId,at,signerName,s.id,revision),
          // First save takes the researcher's next number; later re-saves keep it.
          db().prepare('UPDATE writing_sessions SET signer_serial=(SELECT COALESCE(MAX(signer_serial),0)+1 FROM writing_sessions WHERE owner_id=?) WHERE id=? AND signer_serial IS NULL').bind(s.owner_id,s.id),
          db().prepare("UPDATE save_events SET status='saved',file_id=? WHERE id=?").bind(fileId,eventId),
        ]);
        return json(await metadata(await session(r,s.id)));
      }catch(e){
        await db().batch([db().prepare("UPDATE writing_sessions SET status='failed' WHERE id=? AND revision=?").bind(s.id,revision),db().prepare("UPDATE save_events SET status='failed',error=? WHERE id=?").bind('generation_failed',eventId)]);
        await bucket().delete(key);throw e;
      }
    }
  }
  return json({error:'找不到這個功能。'},404);
}
async function route(r:Request){
  try{
    if(r.method==='POST'){
      const origin=r.headers.get('origin');
      if(origin&&origin!==new URL(r.url).origin)fail('無法接受這個來源的請求。',403);
    }
    return await handle(r);
  }catch(e:any){return json({error:e.status?e.message:'暫時無法完成操作，請稍後再試。'},e.status||500);}
}
export const GET=route;export const POST=route;
