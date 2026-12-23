/* ============================================================
   /api/verify
   ------------------------------------------------------------
   Checks a submitted password against the ADMIN_PASSWORD
   environment variable (set in your Vercel project settings —
   see README). The password itself never appears in any file in
   this repository, which is a real improvement over checking it
   in the browser: nobody can find it by reading the site's code.
   ============================================================ */

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false });
    return;
  }

  const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
  let body;
  try {
    body = req.body && typeof req.body === "object" ? req.body : JSON.parse(req.body || "{}");
  } catch (err) {
    body = {};
  }

  const ok = Boolean(ADMIN_PASSWORD) && body.password === ADMIN_PASSWORD;
  res.status(200).json({ ok });
};
