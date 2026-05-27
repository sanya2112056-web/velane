# 🎛️ BeatForge — AI Music Studio Telegram Mini App

Особиста AI-студія в Telegram. Завантажуй відео → витягуй звуки → накладай ефекти → зводь трек → MP3.

## Що вміє

- 📹 Завантаження до 20 відео/аудіо файлів
- 🎛️ Розбиття на стеми: вокал / барабани / бас / решта (Demucs)
- ✨ Промт-обробка: пишеш "reverb + autotune" → AI застосовує
- 🎚️ 23 аудіо ефекти: Reverb, Delay, Chorus, Flanger, Phaser, Distortion, Bitcrush, Vinyl, Pitch Shift, Autotune, Robot Voice, Vocoder, EQ, Compressor, Lo/Hi-pass Filter, Time Stretch, Tape Stop, Stutter, Reverse, Fade In/Out, Normalize
- 🎼 Багатодоріжковий мікшер: drag-and-drop, mute/solo, volume per track, loop
- 💾 Фінальне зведення в MP3 (320kbps, EBU R128 нормалізація)

---

## Деплой за 15 хвилин

### Крок 1: GitHub

1. Зайди на github.com → New repository → назви `beatforge`
2. Завантаж всі файли з цієї папки у репо

### Крок 2: Backend на Railway

1. Зайди на railway.app → New Project → Deploy from GitHub
2. Вибери репо `beatforge`, папку `/backend`
3. Railway автоматично знайде `nixpacks.toml` і встановить ffmpeg + Python бібліотеки
4. Після деплою скопіюй URL типу `https://beatforge-backend.up.railway.app`
5. У Settings → Environment Variables додай:
   ```
   PORT=8000
   ```

⚠️ Railway безкоштовний план: 500 годин/місяць. Для особистого використання вистачить.

### Крок 3: Frontend на Vercel

1. Зайди на vercel.com → New Project → Import from GitHub
2. Вибери репо `beatforge`, папку `/frontend`
3. Framework: Vite
4. Build command: `npm run build`
5. Output directory: `dist`
6. У Environment Variables додай:
   ```
   VITE_API_URL=https://beatforge-backend.up.railway.app
   ```
7. Deploy → скопіюй URL типу `https://beatforge.vercel.app`

### Крок 4: Telegram Bot

1. Відкрий @BotFather в Telegram
2. `/newbot` → назви бота (напр. `BeatForgeBot`)
3. Скопіюй токен

4. На Railway → New Service → GitHub repo, папка `/bot`
5. Environment Variables:
   ```
   BOT_TOKEN=твій_токен_від_botfather
   MINI_APP_URL=https://beatforge.vercel.app
   ```

6. Повернись в BotFather:
   - `/setmenubutton` → вибери бота → "Configure menu button"
   - URL: `https://beatforge.vercel.app`
   - Text: `🎛️ BeatForge Studio`

### Крок 5: Готово!

Відкрий свого бота в Telegram → натисни кнопку меню → студія відкривається прямо в Telegram.

---

## Структура проєкту

```
beatforge/
├── backend/
│   ├── main.py          # FastAPI сервер з усіма ефектами
│   ├── requirements.txt  # Python залежності
│   ├── nixpacks.toml    # Railway: ffmpeg + rubberband
│   └── railway.toml     # Railway конфіг
├── frontend/
│   ├── src/
│   │   ├── App.jsx      # Весь UI: завантаження, мікшер, ефекти
│   │   └── main.jsx     # React entry
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
└── bot/
    ├── bot.py           # Telegram бот
    └── requirements.txt
```

---

## API Endpoints

| Метод | URL | Опис |
|-------|-----|------|
| POST | `/upload` | Завантажити відео/аудіо файл |
| POST | `/separate/{file_id}` | Запустити розбиття на стеми (Demucs) |
| GET | `/status/{file_id}` | Статус розбиття |
| POST | `/process/{file_id}` | Обробка звуку з промтом |
| POST | `/apply_effect/{file_id}` | Застосувати ефекти напряму |
| GET | `/audio/{file_id}` | Отримати аудіо файл |
| GET | `/stem/{file_id}/{stem}` | Отримати конкретний стем |
| GET | `/processed/{job_id}` | Отримати оброблений файл |
| POST | `/mix` | Звести всі доріжки в один файл |
| DELETE | `/file/{file_id}` | Видалити файл |

---

## Промти для ефектів (приклади)

```
reverb               → реверберація
delay                → ехо
chorus               → хорус
pitch up             → підвищення тону (+3 пт)
pitch down           → зниження тону (-3 пт)
autotune major       → автотюн по мажорній гамі
autotune minor       → автотюн по мінорній гамі
slow down            → уповільнення (0.7x)
speed up             → прискорення (1.5x)
distortion           → дисторшн
bitcrush             → 8-bit ефект
vinyl                → вініловий шум
tape stop            → tape stop ефект
stutter              → статтер/заїкання
reverse              → реверс (задом наперед)
bass boost           → підсилення басів
robot                → голос робота
vocoder              → вокодер
compress             → компресор
eq bass              → підсилення EQ низів
normalize            → нормалізація гучності
fade in              → плавне вкл.
fade out             → плавне викл.
```

Можна комбінувати: `reverb + pitch up + autotune minor`

---

## Ціна

- **Railway**: безкоштовно (500 год/міс) або $5/міс Pro
- **Vercel**: безкоштовно
- **Demucs**: запускається на CPU Railway (~30-60с на трек)
- **Загалом**: $0-5/міс для особистого використання

---

## Відомі обмеження

- Demucs на CPU залежно від залізниці займає 30-120с на 3-хв трек
- Файли зберігаються тільки поки запущений сервер Railway (перезапуск = очищення)
- Для постійного збереження потрібен окремий сторадж (наприклад Cloudflare R2)
- iOS Safari може мати проблеми з фоновим аудіо — використовуй Android або ПК
