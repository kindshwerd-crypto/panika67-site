# ПАНИКА 67 — сайт канала

Готовый проект: сайт с последними 5 роликами YouTube, лентой публикаций, комментариями через Google, админ-панелью и падающим снегом.

## Что внутри
- `public/index.html` — страница сайта.
- `public/styles.css` — оформление.
- `public/app.js` — интерактивность, загрузка роликов и работа с API.
- `server.js` — сервер, Google OAuth, API, права администратора.
- PostgreSQL — хранение пользователей, публикаций, комментариев и сессий.

## Локальный запуск
1. Установи Node.js 20 или новее.
2. Создай PostgreSQL базу данных.
3. Скопируй `.env.example` в `.env` и заполни значения.
4. Выполни `npm install`.
5. Запусти `npm start`, затем открой `http://localhost:3000`.

## Настройка Google-входа
В Google Cloud Console создай OAuth Client ID типа **Web application**.
Добавь Authorized redirect URI:
- Локально: `http://localhost:3000/auth/google/callback`
- На Render: `https://ТВОЙ-ДОМЕН.onrender.com/auth/google/callback`

Добавь домен сайта в Authorized JavaScript origins, если Google Console этого требует. Включи Google OAuth consent screen и разреши scope `openid`, `email`, `profile` (Passport запрашивает profile и email).

Не публикуй `GOOGLE_CLIENT_SECRET` и `SESSION_SECRET` в GitHub.

## Render
Создай PostgreSQL в Render и Web Service из GitHub-репозитория.

- Build Command: `npm install`
- Start Command: `npm start`
- Runtime: Node
- Добавь переменные окружения из `.env.example` в Environment на Render.
- `DATABASE_URL` — Internal Database URL твоей Render PostgreSQL.
- `BASE_URL` — полный адрес сайта, например `https://имя.onrender.com`.
- `GOOGLE_CALLBACK_URL` — `https://имя.onrender.com/auth/google/callback`.
- `ADMIN_EMAILS` — твой Gmail (можно несколько через запятую).
- `SESSION_SECRET` — длинная случайная строка.
- `YOUTUBE_CHANNEL_ID` уже заполнен ID канала ПАНИКА 67.

Сервер автоматически создаёт таблицы при первом запуске.

## Важно
- Видео подтягиваются из публичной YouTube RSS-ленты канала, без YouTube API key.
- Комментарии доступны только вошедшим пользователям Google.
- Админ-права выдаются только Gmail из `ADMIN_EMAILS`.
- Для публичного продакшн-сайта настрой HTTPS и проверь OAuth consent screen в Google Cloud.
- Не добавляй `.env` в GitHub. Используй `.env.example` только как шаблон.
