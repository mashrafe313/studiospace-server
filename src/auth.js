// Challenge 1 — JWT security with HTTPOnly cookies.
// After sign-in the client asks this API to mint a JWT; it is stored in an
// HTTPOnly cookie (never readable from JavaScript) and every mutating route
// rejects requests without a valid cookie with 401 Unauthorized.
const jwt = require("jsonwebtoken");

const SECRET = () => process.env.JWT_SECRET || "dev-only-change-me";
const isProd = () => process.env.NODE_ENV === "production";

function issueToken(res, user) {
  const token = jwt.sign(
    { email: user.email, name: user.name || "" },
    SECRET(),
    { expiresIn: "7d" }
  );
  res.cookie("token", token, {
    httpOnly: true,
    secure: isProd(),
    sameSite: isProd() ? "none" : "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
  return token;
}

function clearToken(res) {
  res.clearCookie("token", {
    httpOnly: true,
    secure: isProd(),
    sameSite: isProd() ? "none" : "lax",
  });
}

function verifyToken(req, res, next) {
  const token = req.cookies?.token;
  if (!token) {
    return res.status(401).json({ success: false, message: "Unauthorized: no token cookie" });
  }
  try {
    req.user = jwt.verify(token, SECRET());
    return next();
  } catch {
    return res.status(401).json({ success: false, message: "Unauthorized: invalid or expired token" });
  }
}

module.exports = { issueToken, clearToken, verifyToken };
