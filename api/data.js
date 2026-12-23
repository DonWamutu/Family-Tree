/* ============================================================
   /api/data
   ------------------------------------------------------------
   A tiny "database" endpoint backed by Upstash Redis (connected
   through the Vercel Marketplace — see README section on setup).

   No npm packages needed: this talks to Upstash's REST API
   directly with fetch(), which is built into Node.js on Vercel.

   GET  -> returns the current { data, meta }, or { data: null,
           meta: null } if nothing has been saved yet.
   POST -> saves a new { data, meta }. Requires the admin password
           in an "Authorization: Bearer <password>" header, checked
           against the ADMIN_PASSWORD environment variable — never
           against anything written in this file.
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
const DATA_KEY = "familyTreeData";

async function redisGet(key) {
  const res = await fetch(`${REDIS_URL}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${REDIS_TOKEN}` }
  });
  if (!res.ok) throw new Error(`Redis GET failed (${res.status})`);
  const json = await res.json();
  return json.result;
}

async function redisSet(key, value) {
  const res = await fetch(`${REDIS_URL}/set/${encodeURIComponent(key)}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "text/plain"
    },
    body: value
  });
  if (!res.ok) throw new Error(`Redis SET failed (${res.status})`);
  const json = await res.json();
  return json.result === "OK";
}

module.exports = async (req, res) => {
  if (!REDIS_URL || !REDIS_TOKEN) {
    res.status(500).json({
      error: "The database isn't connected yet. See the README section 'Connecting the free database' in the project files."
    });
    return;
  }

  if (req.method === "GET") {
    try {
      const raw = await redisGet(DATA_KEY);
      if (!raw) {
        res.status(200).json({ data: null, meta: null });
        return;
      }
      res.status(200).json(JSON.parse(raw));
    } catch (err) {
      res.status(500).json({ error: "Could not read from the database." });
    }
    return;
  }

  if (req.method === "POST") {
    const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
    const authHeader = req.headers.authorization || "";
    const providedPassword = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";

    if (!ADMIN_PASSWORD || providedPassword !== ADMIN_PASSWORD) {
      res.status(401).json({ error: "Wrong or missing admin password." });
      return;
    }

    try {
      const body = req.body && typeof req.body === "object" ? req.body : JSON.parse(req.body || "{}");
      const payload = JSON.stringify({ data: body.data, meta: body.meta });
      const ok = await redisSet(DATA_KEY, payload);
      if (!ok) throw new Error("Redis SET did not return OK");
      res.status(200).json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: "Could not save to the database: " + (err && err.message ? err.message : "unknown error") });
    }
    return;
  }

  res.status(405).json({ error: "Method not allowed" });
};
