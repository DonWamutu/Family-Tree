/* ============================================================
   /api/photo
   ------------------------------------------------------------
   Stores every uploaded photo as its own record in the database
   and serves it back as a normal image file.

   POST   (admin only)  body { image: "data:image/jpeg;base64,..." }
                        -> { url: "/api/photo?id=..." }
   GET    ?id=...       -> the image itself (cached by browsers)
   DELETE (admin only)  ?id=...  -> removes the photo record

   Where the file goes: if a Vercel Blob store is connected (the
   BLOB_READ_WRITE_TOKEN variable exists), photos are stored there
   (1 GB free). Otherwise they fall back to the Redis database.
   Photos already stored in Redis keep working either way.

   Keeping photos out of the main family data means uploads never
   hit size limits, the page loads quickly, and nobody has to edit
   any source code to add pictures.
   ============================================================ */

function findEnv(pattern) {
  const key = Object.keys(process.env).find(k => pattern.test(k) && process.env[k]);
  return key ? process.env[key] : undefined;
}

const REDIS_URL =
  process.env.KV_REST_API_URL ||
  process.env.UPSTASH_REDIS_REST_URL ||
  findEnv(/(_REST_API_URL|REDIS_REST_URL)$/);
const REDIS_TOKEN =
  process.env.KV_REST_API_TOKEN ||
  process.env.UPSTASH_REDIS_REST_TOKEN ||
  findEnv(/(_REST_API_TOKEN|REDIS_REST_TOKEN)$/);

const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;
const MAX_DATA_URL_LENGTH = 3 * 1024 * 1024; // roughly 2.2 MB of image, far above a resized photo

async function redisCall(path, options = {}) {
  const res = await fetch(`${REDIS_URL}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, ...(options.headers || {}) }
  });
  if (!res.ok) throw new Error(`Redis request failed (${res.status})`);
  return res.json();
}

function isAdmin(req) {
  const expected = process.env.ADMIN_PASSWORD;
  const header = req.headers.authorization || "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  return Boolean(expected) && provided === expected;
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

module.exports = async (req, res) => {
  const hasRedis = Boolean(REDIS_URL && REDIS_TOKEN);

  try {
    if (req.method === "GET") {
      if (!hasRedis) {
        res.status(500).send("The database isn't connected yet.");
        return;
      }
      const id = String(req.query.id || "");
      if (!/^[a-z0-9]+$/.test(id)) {
        res.status(400).send("Bad id");
        return;
      }
      const { result } = await redisCall(`/get/${encodeURIComponent("photo:" + id)}`);
      const match = typeof result === "string" && result.match(/^data:(image\/[a-z+.-]+);base64,(.+)$/);
      if (!match) {
        res.status(404).send("Not found");
        return;
      }
      res.setHeader("Content-Type", match[1]);
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.status(200).send(Buffer.from(match[2], "base64"));
      return;
    }

    if (req.method === "POST") {
      if (!isAdmin(req)) {
        res.status(401).json({ error: "Wrong or missing admin password." });
        return;
      }
      const body = req.body && typeof req.body === "object" ? req.body : JSON.parse(req.body || "{}");
      const image = body.image;
      if (typeof image !== "string" || !/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > MAX_DATA_URL_LENGTH) {
        res.status(400).json({ error: "That does not look like a valid image." });
        return;
      }
      if (BLOB_TOKEN) {
        const { put } = require("@vercel/blob");
        const match = image.match(/^data:(image\/[a-z]+);base64,(.+)$/);
        const extension = match[1] === "image/png" ? "png" : match[1] === "image/webp" ? "webp" : "jpg";
        const blob = await put(`family/photo.${extension}`, Buffer.from(match[2], "base64"), {
          access: "public",
          addRandomSuffix: true,
          contentType: match[1],
          token: BLOB_TOKEN
        });
        res.status(200).json({ url: blob.url });
        return;
      }
      if (!hasRedis) {
        res.status(500).json({ error: "The database isn't connected yet." });
        return;
      }
      const id = newId();
      await redisCall(`/set/${encodeURIComponent("photo:" + id)}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: image
      });
      res.status(200).json({ url: `/api/photo?id=${id}` });
      return;
    }

    if (req.method === "DELETE") {
      if (!isAdmin(req)) {
        res.status(401).json({ error: "Wrong or missing admin password." });
        return;
      }
      const blobUrl = String(req.query.url || "");
      if (blobUrl) {
        let host = "";
        try { host = new URL(blobUrl).hostname; } catch (e) { /* invalid */ }
        if (!BLOB_TOKEN || !host.endsWith(".blob.vercel-storage.com")) {
          res.status(400).json({ error: "Bad url" });
          return;
        }
        const { del } = require("@vercel/blob");
        await del(blobUrl, { token: BLOB_TOKEN });
        res.status(200).json({ ok: true });
        return;
      }
      const id = String(req.query.id || "");
      if (!/^[a-z0-9]+$/.test(id) || !hasRedis) {
        res.status(400).json({ error: "Bad id" });
        return;
      }
      await redisCall(`/del/${encodeURIComponent("photo:" + id)}`);
      res.status(200).json({ ok: true });
      return;
    }

    res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    res.status(500).json({ error: "Photo storage failed: " + (err && err.message ? err.message : "unknown error") });
  }
};
