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
  const { email, name, exp, signature } = req.body || {};
  if (!email) return res.status(400).json({ success: false, message: "Email is required" });
  const bridgeSecret = process.env.TOKEN_BRIDGE_SECRET;
  if (bridgeSecret) {
    // The Next.js server verified the BetterAuth session and signed this
    // short-lived assertion; verify it before minting the JWT cookie.
    const crypto = require("crypto");
    const expected = crypto.createHmac("sha256", bridgeSecret)
      .update(`${email}|${name || ""}|${exp}`).digest("hex");
    const valid = signature && exp > Date.now() &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature).padEnd(expected.length, "0").slice(0, expected.length)));
    if (!valid) {
      return res.status(401).json({ success: false, message: "Unauthorized token request" });
    }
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

// --- Bookings ---------------------------------------------------------------
// Challenge 2 — double-booking prevention: before saving, check the requested
// hours against existing Confirmed bookings for the same studio and date and
// reject any overlap with a clear error.
const toMinutes = (t) => {
  const [h, m] = String(t || "").split(":").map(Number);
  return Number.isFinite(h) ? h * 60 + (m || 0) : NaN;
};

app.post("/api/bookings", verifyToken, async (req, res, next) => {
  try {
    const { studioId, date, startTime, endTime, guests, notes } = req.body || {};
    if (!studioId || !date || !startTime || !endTime) {
      return res.status(400).json({ success: false, message: "Studio, date, start and end time are required" });
    }
    const start = toMinutes(startTime);
    const end = toMinutes(endTime);
    if (!(end > start)) {
      return res.status(400).json({ success: false, message: "End time must be after start time" });
    }
    const studio = await store.getStudio(studioId);
    if (!studio) return res.status(404).json({ success: false, message: "Studio not found" });
    if (Number(guests) > studio.maxCapacity) {
      return res.status(400).json({ success: false, message: `This studio holds a maximum of ${studio.maxCapacity} people` });
    }

    const confirmed = await store.bookingsForStudio(studioId, date);
    const clash = confirmed.find((b) => start < toMinutes(b.endTime) && end > toMinutes(b.startTime));
    if (clash) {
      return res.status(409).json({
        success: false,
        message: `That time overlaps a confirmed booking (${clash.startTime}–${clash.endTime}). Please choose another slot.`,
      });
    }

    const hours = (end - start) / 60;
    const booking = await store.createBooking({
      studioId: String(studioId),
      studioTitle: studio.title,
      studioImage: studio.image,
      location: studio.location,
      date, startTime, endTime,
      guests: Number(guests) || 1,
      notes: notes || "",
      hours,
      hourlyRate: studio.hourlyRate,
      securityDeposit: studio.securityDeposit,
      totalPrice: Math.round(hours * studio.hourlyRate * 100) / 100,
      userEmail: req.user.email,
      userName: req.user.name || "",
      status: "Pending",
    });
    return res.status(201).json({ success: true, message: "Booking request sent", data: booking });
  } catch (err) { return next(err); }
});

app.get("/api/bookings", verifyToken, async (req, res, next) => {
  try {
    // A user only ever sees their own bookings, whatever email they pass.
    const bookings = await store.listBookings(req.user.email);
    res.json({ success: true, data: bookings });
  } catch (err) { next(err); }
});

app.patch("/api/bookings/:id/cancel", verifyToken, async (req, res, next) => {
  try {
    const booking = await store.getBooking(req.params.id);
    if (!booking) return res.status(404).json({ success: false, message: "Booking not found" });
    if (booking.userEmail !== req.user.email) {
      return res.status(403).json({ success: false, message: "Forbidden: not your booking" });
    }
    if (booking.status !== "Pending") {
      return res.status(400).json({ success: false, message: "Only pending bookings can be cancelled" });
    }
    const updated = await store.updateBookingStatus(req.params.id, "Cancelled");
    return res.json({ success: true, message: "Booking cancelled", data: updated });
  } catch (err) { return next(err); }
});


app.get("/api/bookings/incoming", verifyToken, async (req, res, next) => {
  try {
    const bookings = await store.listIncomingBookings(req.user.email);
    res.json({ success: true, data: bookings });
  } catch (err) { next(err); }
});

// Hosts move bookings Pending -> Confirmed -> Completed (or cancel a request).
app.patch("/api/bookings/:id/status", verifyToken, async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!["Confirmed", "Completed", "Cancelled"].includes(status)) {
      return res.status(400).json({ success: false, message: "Invalid status" });
    }
    const booking = await store.getBooking(req.params.id);
    if (!booking) return res.status(404).json({ success: false, message: "Booking not found" });
    const studio = await store.getStudio(booking.studioId);
    if (!studio || studio.ownerEmail !== req.user.email) {
      return res.status(403).json({ success: false, message: "Forbidden: not your studio" });
    }
    if (status === "Confirmed") {
      const confirmed = await store.bookingsForStudio(booking.studioId, booking.date);
      const clash = confirmed.find((b) => b._id !== booking._id &&
        toMinutes(booking.startTime) < toMinutes(b.endTime) &&
        toMinutes(booking.endTime) > toMinutes(b.startTime));
      if (clash) {
        return res.status(409).json({ success: false, message: "That slot overlaps an already confirmed booking" });
      }
    }
    const updated = await store.updateBookingStatus(req.params.id, status);
    return res.json({ success: true, message: `Booking ${status.toLowerCase()}`, data: updated });
  } catch (err) { return next(err); }
});

// --- Wishlist (optional requirement) ---------------------------------------
app.get("/api/wishlist", verifyToken, async (req, res, next) => {
  try {
    res.json({ success: true, data: await store.listWishlist(req.user.email) });
  } catch (err) { next(err); }
});

app.post("/api/wishlist", verifyToken, async (req, res, next) => {
  try {
    const { studioId } = req.body || {};
    if (!studioId) return res.status(400).json({ success: false, message: "studioId is required" });
    const result = await store.toggleWishlist(req.user.email, studioId);
    return res.json({
      success: true,
      message: result.saved ? "Saved to your wishlist" : "Removed from your wishlist",
      data: result,
    });
  } catch (err) { return next(err); }
});

app.use((req, res) => res.status(404).json({ success: false, message: "Route not found" }));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ success: false, message: "Internal server error" });
});

store.init()
  .then(() => app.listen(port, () => console.log(`StudioSpace API listening on port ${port}`)))
  .catch((err) => { console.error("Failed to start:", err); process.exit(1); });
