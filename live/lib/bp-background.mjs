import { createHash } from "node:crypto";

const maxBytes = 4 * 1024 * 1024;
export const bpBackgroundBodyLimit = Math.ceil(maxBytes / 3) * 4 + 256;
export const bpBackgroundUploadPath = "/api/director/bp-background";
export const bpBackgroundReadPath = /^\/api\/obs\/bp-background\/([a-f0-9]{64})$/;
const storageNamespace = "bp-backgrounds";

function imageType(bytes) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP")
    return "image/webp";
  return null;
}

export async function uploadBpBackground(storage, readPayload) {
  try {
    const payload = await readPayload();
    const image = payload?.image;
    if (typeof image !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
      return Response.json({ error:"请选择 PNG、JPEG 或 WebP 图片" }, { status:400 });
    }
    const bytes = Buffer.from(image, "base64");
    if (bytes.length > maxBytes) return Response.json({ error:"图片需小于或等于 4 MiB" }, { status:413 });
    if (!imageType(bytes)) return Response.json({ error:"请选择有效的 PNG、JPEG 或 WebP 图片" }, { status:400 });
    const id = createHash("sha256").update(bytes).digest("hex");
    await storage.write(storageNamespace, id, { image });
    return Response.json({ id });
  } catch (error) {
    if (error.status === 413 || error.code === "payload_too_large")
      return Response.json({ error:"图片需小于或等于 4 MiB" }, { status:413 });
    if (error instanceof SyntaxError) return Response.json({ error:"上传内容无效" }, { status:400 });
    return Response.json({ error:"背景素材保存失败" }, { status:503 });
  }
}

export async function readBpBackground(storage, id) {
  try {
    const record = await storage.read(storageNamespace, id);
    if (typeof record?.image !== "string") return new Response(null, { status:404 });
    const bytes = Buffer.from(record.image, "base64");
    const type = imageType(bytes);
    if (!type) return new Response(null, { status:404 });
    return new Response(bytes, { headers:{
      "Content-Type":type, "Cache-Control":"private, max-age=31536000, immutable",
      "X-Content-Type-Options":"nosniff",
    } });
  } catch {
    return new Response(null, { status:503 });
  }
}
