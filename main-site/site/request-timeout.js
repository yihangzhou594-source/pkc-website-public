// Keep request deadlines on older browsers which have AbortController but
// do not expose AbortSignal.timeout. Leave the native path untouched.
export function requestTimeout(milliseconds){
 if(typeof AbortSignal!=='undefined'&&typeof AbortSignal.timeout==='function')return AbortSignal.timeout(milliseconds);
 const controller=new AbortController();
 const timer=setTimeout(()=>{
  try{controller.abort(new DOMException('The operation timed out.','TimeoutError'));}
  catch{controller.abort();}
 },milliseconds);
 // The browser returns a numeric handle. Node-based fixture tests should not
 // be kept alive after the same request would have completed natively.
 timer?.unref?.();
 return controller.signal;
}
