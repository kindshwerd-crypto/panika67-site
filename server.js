require("dotenv").config();

const express = require("express");
const session = require("express-session");
const passport = require("passport");
const GoogleStrategy = require("passport-google-oauth20").Strategy;
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { Pool } = require("pg");
const PgSession = require("connect-pg-simple")(session);
const { XMLParser } = require("fast-xml-parser");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === "production";

if (isProduction) app.set("trust proxy", 1);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "false" ? false : { rejectUnauthorized: false }
});

const adminEmails = (process.env.ADMIN_EMAILS || "")
  .split(",").map(v => v.trim().toLowerCase()).filter(Boolean);

const googleReady = Boolean(
  process.env.GOOGLE_CLIENT_ID &&
  process.env.GOOGLE_CLIENT_SECRET &&
  process.env.GOOGLE_CALLBACK_URL
);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "https://i.ytimg.com", "https://*.googleusercontent.com"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      frameSrc: ["https://www.youtube-nocookie.com"],
      connectSrc: ["'self'"]
    }
  }
}));
app.use(express.json({ limit: "30kb" }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));

app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

app.use(passport.initialize());
app.use(passport.session());

passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((user, done) => done(null, user));

if (googleReady) {
  passport.use(new GoogleStrategy({
    clientID: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    callbackURL: process.env.GOOGLE_CALLBACK_URL
  }, async (_accessToken, _refreshToken, profile, done) => {
    try {
      const email = (profile.emails?.[0]?.value || "").toLowerCase();
      if (!email) return done(new Error("Google не вернул email"));
      const result = await pool.query(
        `INSERT INTO site_users (google_id, email, display_name, avatar_url)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (google_id) DO UPDATE SET
           email = EXCLUDED.email,
           display_name = EXCLUDED.display_name,
           avatar_url = EXCLUDED.avatar_url
         RETURNING google_id, email, display_name, avatar_url`,
        [profile.id, email, profile.displayName || "Пользователь", profile.photos?.[0]?.value || null]
      );
      const row = result.rows[0];
      done(null, {
        id: row.google_id,
        email: row.email,
        name: row.display_name,
        avatar: row.avatar_url,
        isAdmin: adminEmails.includes(row.email)
      });
    } catch (err) {
      done(err);
    }
  }));
}

const requireLogin = (req, res, next) => {
  if (!req.isAuthenticated?.()) return res.status(401).json({ error: "Сначала войди через Google." });
  next();
};
const requireAdmin = (req, res, next) => {
  if (!req.isAuthenticated?.()) return res.status(401).json({ error: "Нужно войти." });
  if (!adminEmails.includes((req.user.email || "").toLowerCase())) {
    return res.status(403).json({ error: "Эта функция доступна только администратору." });
  }
  next();
};

const writeLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "Слишком много действий. Попробуй через минуту." }
});

app.get("/auth/google", (req, res, next) => {
  if (!googleReady) return res.status(503).send("Google OAuth ещё не настроен. Заполни переменные GOOGLE_*.");
  passport.authenticate("google", { scope: ["profile", "email"], prompt: "select_account" })(req, res, next);
});

app.get("/auth/google/callback", (req, res, next) => {
  if (!googleReady) return res.redirect("/?auth=not-configured");
  passport.authenticate("google", {
    failureRedirect: "/?auth=failed",
    successRedirect: "/?auth=success"
  })(req, res, next);
});

app.post("/auth/logout", (req, res, next) => {
  req.logout(err => {
    if (err) return next(err);
    req.session.destroy(() => res.json({ ok: true }));
  });
});

app.get("/api/me", (req, res) => {
  if (!req.isAuthenticated?.()) return res.json({ user: null });
  res.json({ user: {
    name: req.user.name,
    email: req.user.email,
    avatar: req.user.avatar,
    isAdmin: adminEmails.includes((req.user.email || "").toLowerCase())
  }});
});

app.get("/api/videos", async (_req, res) => {
  try {
    const channelId = process.env.YOUTUBE_CHANNEL_ID || "UCdeU0T9H4piIuTM7QZ2Mihg";
    const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
    const response = await fetch(feedUrl, { headers: { "User-Agent": "Panika67Site/1.0" } });
    if (!response.ok) throw new Error(`YouTube RSS ответил ${response.status}`);
    const xml = await response.text();
    const parser = new XMLParser({ ignoreAttributes: false });
    const parsed = parser.parse(xml);
    const entries = parsed.feed?.entry ? [].concat(parsed.feed.entry) : [];
    const videos = entries.slice(0, 5).map(entry => {
      const videoId = entry["yt:videoId"];
      return {
        id: videoId,
        title: entry.title || "Новое видео",
        published: entry.published || "",
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
        thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`
      };
    });
    res.set("Cache-Control", "public, max-age=300");
    res.json({ videos });
  } catch (err) {
    console.error("YouTube feed error:", err.message);
    res.status(502).json({ error: "Не получилось загрузить ролики YouTube. Попробуй позже." });
  }
});

app.get("/api/posts", async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT p.id, p.title, p.body, p.created_at,
              u.display_name AS author_name
       FROM posts p JOIN site_users u ON u.google_id = p.author_google_id
       ORDER BY p.created_at DESC LIMIT 50`
    );
    res.json({ posts: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Не удалось загрузить публикации." });
  }
});

app.post("/api/posts", requireAdmin, writeLimiter, async (req, res) => {
  const title = String(req.body.title || "").trim();
  const body = String(req.body.body || "").trim();
  if (!title || !body) return res.status(400).json({ error: "Заполни заголовок и текст." });
  if (title.length > 120 || body.length > 4000) return res.status(400).json({ error: "Слишком длинный текст." });
  try {
    const result = await pool.query(
      `INSERT INTO posts (author_google_id, title, body) VALUES ($1, $2, $3)
       RETURNING id, title, body, created_at`,
      [req.user.id, title, body]
    );
    res.status(201).json({ post: { ...result.rows[0], author_name: req.user.name } });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Не удалось опубликовать пост." });
  }
});

app.delete("/api/posts/:id", requireAdmin, writeLimiter, async (req, res) => {
  try {
    await pool.query("DELETE FROM posts WHERE id = $1", [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Не удалось удалить пост." });
  }
});

app.get("/api/comments", async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT c.id, c.body, c.created_at,
              u.display_name AS author_name, u.avatar_url AS author_avatar
       FROM comments c JOIN site_users u ON u.google_id = c.author_google_id
       ORDER BY c.created_at DESC LIMIT 100`
    );
    res.json({ comments: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Не удалось загрузить комментарии." });
  }
});

app.post("/api/comments", requireLogin, writeLimiter, async (req, res) => {
  const body = String(req.body.body || "").trim();
  if (!body) return res.status(400).json({ error: "Комментарий не может быть пустым." });
  if (body.length > 1000) return res.status(400).json({ error: "Максимум 1000 символов." });
  try {
    const result = await pool.query(
      `INSERT INTO comments (author_google_id, body) VALUES ($1, $2)
       RETURNING id, body, created_at`,
      [req.user.id, body]
    );
    res.status(201).json({ comment: {
      ...result.rows[0], author_name: req.user.name, author_avatar: req.user.avatar
    }});
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Не удалось отправить комментарий." });
  }
});

app.delete("/api/comments/:id", requireAdmin, writeLimiter, async (req, res) => {
  try {
    await pool.query("DELETE FROM comments WHERE id = $1", [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Не удалось удалить комментарий." });
  }
});

app.use(express.static(path.join(__dirname, "public")));
app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

async function start() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_users (
      google_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      display_name TEXT NOT NULL,
      avatar_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS posts (
      id BIGSERIAL PRIMARY KEY,
      author_google_id TEXT NOT NULL REFERENCES site_users(google_id),
      title VARCHAR(120) NOT NULL,
      body VARCHAR(4000) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS comments (
      id BIGSERIAL PRIMARY KEY,
      author_google_id TEXT NOT NULL REFERENCES site_users(google_id),
      body VARCHAR(1000) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS comments_created_at_idx ON comments(created_at DESC);
    CREATE INDEX IF NOT EXISTS posts_created_at_idx ON posts(created_at DESC);
  `);
  app.listen(PORT, () => console.log(`ПАНИКА 67 сайт запущен на порту ${PORT}`));
}

start().catch(err => {
  console.error("Не удалось запустить сервер:", err);
  process.exit(1);
});
