import {mkdirSync,copyFileSync,cpSync,existsSync} from 'node:fs';
mkdirSync('public/pdfjs',{recursive:true});
// Must match the legacy build imported by app/workspace.tsx (it supports older iPhones).
copyFileSync('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs','public/pdfjs/pdf.worker.min.mjs');
for(const dir of ['cmaps','standard_fonts','wasm']) if(existsSync('node_modules/pdfjs-dist/'+dir))cpSync('node_modules/pdfjs-dist/'+dir,'public/pdfjs/'+dir,{recursive:true});
console.log('PDF reader assets ready.');
