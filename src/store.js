// Data layer. Uses MongoDB when MONGODB_URI is set (the deployed setup).
// Without a URI it falls back to an in-memory store seeded with the starter
// catalogue, so the API still runs for a local demo — data then resets on restart.
const crypto = require("crypto");
const { MongoClient, ObjectId } = require("mongodb");
const { seedStudios } = require("./seedData");

let db = null;
const memory = { studios: [], bookings: [], wishlist: [] };
const newId = () => crypto.randomBytes(12).toString("hex");
const oid = (id) => (ObjectId.isValid(id) ? new ObjectId(id) : null);
const clean = (doc) => (doc ? { ...doc, _id: String(doc._id) } : null);

async function init() {
  if (process.env.MONGODB_URI) {
    const client = new MongoClient(process.env.MONGODB_URI);
    await client.connect();
    db = client.db(process.env.DB_NAME || "studiospace");
    const count = await db.collection("studios").countDocuments();
    if (count === 0) {
      await db.collection("studios").insertMany(
        seedStudios.map((s) => ({ ...s, createdAt: new Date() }))
      );
      console.log(`Seeded ${seedStudios.length} studios into MongoDB`);
    }
    console.log("Connected to MongoDB");
  } else {
    memory.studios = seedStudios.map((s) => ({ ...s, _id: newId(), createdAt: new Date() }));
    console.log("MONGODB_URI not set — using in-memory store (demo mode)");
  }
}

async function listStudios({ category, search, email, limit, sort } = {}) {
  let rows;
  if (db) {
    const query = {};
    if (category && category !== "All") query.category = category;
    if (email) query.ownerEmail = email;
    if (search) query.$or = [
      { title: { $regex: search, $options: "i" } },
      { location: { $regex: search, $options: "i" } },
      { category: { $regex: search, $options: "i" } },
    ];
    const sortSpec = sort === "price-asc" ? { hourlyRate: 1 }
      : sort === "price-desc" ? { hourlyRate: -1 }
      : sort === "newest" ? { createdAt: -1 }
      : { rating: -1, createdAt: -1 };
    let cursor = db.collection("studios").find(query).sort(sortSpec);
    if (limit) cursor = cursor.limit(Number(limit));
    rows = await cursor.toArray();
  } else {
    rows = memory.studios.filter((s) =>
      (!category || category === "All" || s.category === category) &&
      (!email || s.ownerEmail === email) &&
      (!search || `${s.title} ${s.location} ${s.category}`.toLowerCase().includes(search.toLowerCase()))
    );
    rows.sort((a, b) =>
      sort === "price-asc" ? a.hourlyRate - b.hourlyRate
      : sort === "price-desc" ? b.hourlyRate - a.hourlyRate
      : sort === "newest" ? new Date(b.createdAt) - new Date(a.createdAt)
      : b.rating - a.rating);
    if (limit) rows = rows.slice(0, Number(limit));
  }
  return rows.map(clean);
}

async function getStudio(id) {
  if (db) {
    const _id = oid(id);
    return _id ? clean(await db.collection("studios").findOne({ _id })) : null;
  }
  return clean(memory.studios.find((s) => s._id === id) || null);
}

async function createStudio(data) {
  const doc = { ...data, rating: data.rating ?? 5.0, reviewsCount: data.reviewsCount ?? 0, createdAt: new Date() };
  if (db) {
    const res = await db.collection("studios").insertOne(doc);
    return clean({ ...doc, _id: res.insertedId });
  }
  doc._id = newId();
  memory.studios.unshift(doc);
  return clean(doc);
}

async function updateStudio(id, data) {
  const { _id, createdAt, ...fields } = data;
  if (db) {
    const key = oid(id);
    if (!key) return null;
    await db.collection("studios").updateOne({ _id: key }, { $set: fields });
    return getStudio(id);
  }
  const row = memory.studios.find((s) => s._id === id);
  if (!row) return null;
  Object.assign(row, fields);
  return clean(row);
}

async function deleteStudio(id) {
  if (db) {
    const key = oid(id);
    if (!key) return false;
    const res = await db.collection("studios").deleteOne({ _id: key });
    return res.deletedCount > 0;
  }
  const before = memory.studios.length;
  memory.studios = memory.studios.filter((s) => s._id !== id);
  return memory.studios.length < before;
}

async function listBookings(email) {
  if (db) {
    const rows = await db.collection("bookings").find(email ? { userEmail: email } : {})
      .sort({ createdAt: -1 }).toArray();
    return rows.map(clean);
  }
  return memory.bookings.filter((b) => !email || b.userEmail === email).map(clean);
}

async function bookingsForStudio(studioId, date) {
  if (db) {
    const rows = await db.collection("bookings")
      .find({ studioId: String(studioId), date, status: "Confirmed" }).toArray();
    return rows.map(clean);
  }
  return memory.bookings.filter(
    (b) => b.studioId === String(studioId) && b.date === date && b.status === "Confirmed"
  ).map(clean);
}

async function createBooking(data) {
  const doc = { ...data, status: data.status || "Pending", createdAt: new Date() };
  if (db) {
    const res = await db.collection("bookings").insertOne(doc);
    return clean({ ...doc, _id: res.insertedId });
  }
  doc._id = newId();
  memory.bookings.unshift(doc);
  return clean(doc);
}

async function getBooking(id) {
  if (db) {
    const _id = oid(id);
    return _id ? clean(await db.collection("bookings").findOne({ _id })) : null;
  }
  return clean(memory.bookings.find((b) => b._id === id) || null);
}

async function updateBookingStatus(id, status) {
  if (db) {
    const key = oid(id);
    if (!key) return null;
    await db.collection("bookings").updateOne({ _id: key }, { $set: { status } });
    return getBooking(id);
  }
  const row = memory.bookings.find((b) => b._id === id);
  if (!row) return null;
  row.status = status;
  return clean(row);
}

async function listIncomingBookings(ownerEmail) {
  const owned = await listStudios({ email: ownerEmail });
  const ids = owned.map((s) => String(s._id));
  if (db) {
    const rows = await db.collection("bookings")
      .find({ studioId: { $in: ids } }).sort({ createdAt: -1 }).toArray();
    return rows.map(clean);
  }
  return memory.bookings.filter((b) => ids.includes(b.studioId)).map(clean);
}

async function toggleWishlist(email, studioId) {
  if (db) {
    const existing = await db.collection("wishlist").findOne({ email, studioId: String(studioId) });
    if (existing) {
      await db.collection("wishlist").deleteOne({ _id: existing._id });
      return { saved: false };
    }
    await db.collection("wishlist").insertOne({ email, studioId: String(studioId), createdAt: new Date() });
    return { saved: true };
  }
  const idx = memory.wishlist.findIndex((w) => w.email === email && w.studioId === String(studioId));
  if (idx >= 0) { memory.wishlist.splice(idx, 1); return { saved: false }; }
  memory.wishlist.push({ _id: newId(), email, studioId: String(studioId) });
  return { saved: true };
}

async function listWishlist(email) {
  if (db) {
    const rows = await db.collection("wishlist").find({ email }).toArray();
    return rows.map((r) => r.studioId);
  }
  return memory.wishlist.filter((w) => w.email === email).map((w) => w.studioId);
}

module.exports = {
  init, listStudios, getStudio, createStudio, updateStudio, deleteStudio,
  listBookings, listIncomingBookings, bookingsForStudio, createBooking, getBooking, updateBookingStatus,
  toggleWishlist, listWishlist,
};
