/**
 * Inlined by `layout.tsx` into a `beforeInteractive` script (must stay ES5-compatible).
 * - Theme from localStorage
 * - Speculative GET /api/v1/portfolio/:addr when `revalon.lastWalletAddress` is a valid 0x address
 */
export const REVALON_BEFORE_INTERACTIVE_BOOT = `(function(){
try{
var th=null;
try{var cm=document.cookie.match(/(?:^|;)\\s*revalon-theme=([^;]*)/);
if(cm&&cm[1]){var cv=decodeURIComponent(cm[1].replace(/^ +/,''));
if(cv==='dark'||cv==='light')th=cv;}}catch(e1){}
if(!th){try{th=localStorage.getItem('revalon-theme');}catch(e2){}}
if(th!=='dark'&&th!=='light')th='light';
document.documentElement.setAttribute('data-theme',th==='dark'?'dark':'light');
try{document.cookie='revalon-theme='+encodeURIComponent(th)+';path=/;max-age='+(31536000)+';SameSite=Lax';}catch(e3){}
try{localStorage.setItem('revalon-theme',th);}catch(e4){}
}catch(e){document.documentElement.setAttribute('data-theme','light');}
try{
var wk='revalon.lastWalletAddress';
var addr=(localStorage.getItem(wk)||'').trim().toLowerCase();
if(!/^0x[a-f0-9]{40}$/.test(addr))return;
globalThis.__REVALON_BOOT__=globalThis.__REVALON_BOOT__||{};
fetch('/api/v1/portfolio/'+addr,{credentials:'same-origin',headers:{'Accept':'application/json'}})
.then(function(r){if(!r.ok)throw new Error('p'+r.status);return r.json();})
.then(function(data){
globalThis.__REVALON_BOOT__.prefetchedPortfolio={address:addr,data:data,at:Date.now()};
})
.catch(function(){try{delete globalThis.__REVALON_BOOT__.prefetchedPortfolio;}catch(e){}});
}catch(e){}
})();`;
