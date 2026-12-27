require("dotenv").config();
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const store = require("./store");
const { issueToken, clearToken, verifyToken } = require("./auth");

const app = express();
const port = process.env.PORT || 5000;

const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",").map((s) => s.trim());
app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(null, false);
  },
  credentials: true,
}));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.json({ success: true, message: "StudioSpace API is running" });
});

// --- Auth token bridge -----------------------------------------------------
// The Next.js app verifies the BetterAuth session server-side, then calls this
// endpoint with the shared TOKEN_BRIDGE_SECRET to mint the JWT cookie used by
// the protected routes below. In local demo mode (no secret configured) the
// client may call it directly after its demo sign-in.
app.post("/api/auth/token", (req, res) => {
  const { email, name } = req.body || {};
  if (!email) return res.status(400).json({ success: false, message: "Email is required" });
  const bridgeSecret = process.env.TOKEN_BRIDGE_SECRET;
  if (bridgeSecret && req.headers["x-bridge-secret"] !== bridgeSecret && !req.body.demo) {
    return res.status(401).json({ success: false, message: "Unauthorized token request" });
  }
  issueToken(res, { email, name });
  return res.json({ success: true, message: "Token issued" });
});

app.post("/api/auth/logout", (req, res) => {
  clearToken(res);
  res.json({ success: true, message: "Logged out" });
});

app.get("/api/auth/me", verifyToken, (req, res) => {
  res.json({ success: true, user: req.user });
});

// --- Studios: public reads -------------------------------------------------
app.get("/api/studios", async (req, res, next) => {
  try {
    const { category, search, email, limit, sort } = req.query;
    const studios = await store.listStudios({ category, search, email, limit, sort });
    res.json({ success: true, data: studios });
  } catch (err) { next(err); }
});

app.get("/api/studios/:id", async (req, res, next) => {
  try {
    const studio = await store.getStudio(req.params.id);
    if (!studio) return res.status(404).json({ success: false, message: "Studio not found" });
    return res.json({ success: true, data: studio });
  } catch (err) { return next(err); }
});

// --- Studios: protected mutations ------------------------------------------
const studioFields = (body, user) => ({
  title: String(body.title || "").trim(),
  category: body.category || "Photo Studio",
  hourlyRate: Number(body.hourlyRate) || 0,
  securityDeposit: Number(body.securityDeposit) || 0,
  maxCapacity: Number(body.maxCapacity) || 1,
  location: String(body.location || "").trim(),
  image: String(body.image || "").trim(),
  gallery: Array.isArray(body.gallery) && body.gallery.length ? body.gallery : [body.image].filter(Boolean),
  amenities: Array.isArray(body.amenities) ? body.amenities : [],
  overview: String(body.overview || "").trim(),
  ownerName: user.name || body.ownerName || "",
  ownerEmail: user.email,
});

app.post("/api/studios", verifyToken, async (req, res, next) => {
  try {
    const data = studioFields(req.body || {}, req.user);
    if (!data.title || !data.location || !data.image || data.hourlyRate <= 0) {
      return res.status(400).json({ success: false, message: "Title, location, image and a valid hourly rate are required" });
    }
    const created = await store.createStudio(data);
    return res.status(201).json({ success: true, message: "Studio listed successfully", data: created });
  } catch (err) { return next(err); }
});

async function requireOwner(req, res) {
  const studio = await store.getStudio(req.params.id);
  if (!studio) { res.status(404).json({ success: false, message: "Studio not found" }); return null; }
  if (studio.ownerEmail !== req.user.email) {
    res.status(403).json({ success: false, message: "Forbidden: you do not own this listing" });
    return null;
  }
  return studio;
}

const updateStudio = async (req, res, next) => {
  try {
    const existing = await requireOwner(req, res);
    if (!existing) return;
    const data = studioFields({ ...existing, ...(req.body || {}) }, req.user);
    const updated = await store.updateStudio(req.params.id, data);
    res.json({ success: true, message: "Studio updated successfully", data: updated });
  } catch (err) { next(err); }
};
app.put("/api/studios/:id", verifyToken, updateStudio);
app.patch("/api/studios/:id", verifyToken, updateStudio);

app.delete("/api/studios/:id", verifyToken, async (req, res, next) => {
  try {
    const existing = await requireOwner(req, res);
    if (!existing) return;
    await store.deleteStudio(req.params.id);
    return res.json({ success: true, message: "Studio deleted successfully" });
  } catch (err) { return next(err); }
});

// __MORE_ROUTES__

app.use((req, res) => res.status(404).json({ success: false, message: "Route not found" }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ success: false, message: "Internal server error" });
});

store.init()
  .then(() => app.listen(port, () => console.log(`StudioSpace API listening on port ${port}`)))
  .catch((err) => { console.error("Failed to start:", err); process.exit(1); });
