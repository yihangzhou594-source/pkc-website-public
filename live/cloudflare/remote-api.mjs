import { handleOCR } from "./ocr.mjs";
const json = (value, status = 200, headers) => Response.json(value, {status, headers});
const cookie = value => "pkc_remote_session=" + encodeURIComponent(value)
  + "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" + (value ? 28800 : 0);

export async function handleRemoteApi(request, env, context) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/api/remote/")) return null;
  const action = url.pathname.slice("/api/remote/".length);
  if (!["GET", "POST"].includes(request.method)) return json({error:"method_not_allowed"}, 405);
  const get = request.method === "GET";
  if (action === "stream" || action === "action") return json({error:"remote_broadcast_removed"}, 410);
  if (action === "access" || action === "refresh-pin") {
    if (get !== (action === "access")) return json({error:"method_not_allowed"}, 405);
    const { pin, pinExpiresAt, sessionCount, maxSessions } = await (await context.remote(action, {})).json();
    return json({ enabled:true, urls:[{url:new URL("/remote", url).href, interface:"公网"}], host:url.hostname, pin, pinExpiresAt, sessionCount, maxSessions });
  }
  if (action === "pair") {
    if (get) return json({error:"method_not_allowed"}, 405);
    const { pin, deviceName } = await request.json();
    const result = await context.remote("pair", {pin, deviceName, ip:request.headers.get("CF-Connecting-IP") || "unknown"});
    const { sessionId, csrf, expiresAt, ...rest } = await result.json();
    if (!result.ok) return json(rest, result.status);
    return json({ok:true, csrf, expiresAt, deviceName:rest.deviceName}, 200, {"Set-Cookie":cookie(sessionId)});
  }
  const verify = await context.remote(action === "logout" && !get ? "logout" : "authorize", {
    sessionId:context.cookies.pkc_remote_session,
    csrf:request.headers.get("X-PKC-CSRF"),
    mutating:!get,
  });
  if (!verify.ok) return verify;
  if (action === "state" && get) {
    const { remote } = await verify.json();
    return json({remote:{csrf:remote.csrf, deviceName:remote.deviceName, expiresAt:remote.expiresAt}});
  }
  if (action === "ocr-draft") return handleOCR(request, env, true);
  if (action === "logout" && !get) return json({ok:true}, 200, {"Set-Cookie":cookie("")});
  return null;
}
