# Learn2Write

![Learn2Write Banner](./docs/banner.png)

A multi-language stroke-order and character writing practice web app (React + TypeScript + Vite PWA) with built-in support for **Japanese** (**Hiragana**, **Katakana**, and daily-use **Kanji**), **Thai**, and **Hindi**, plus an optional self-hosted **Classroom Mode** (Node.js + SQLite) where teachers can add or edit custom languages, draw custom alphabet strokes, share/import stroke datasets, manage student accounts, and track student progress.

- **Without a backend (e.g. GitHub Pages):** Runs as a 100% offline, zero-backend SPA using browser-local profiles (`localStorage` + `IndexedDB`).
- **With the Classroom backend:** Automatically detects `/api/health`, enables Teacher (Admin) and Student login, custom languages/strokes, assignments, and SQLite progress sync with an offline queue.

**Live Static App:** https://aayushkumaraks.github.io/Learn2Write/

---

## Features

- **100% Offline Single-Page App & Auto-Updating Cache:** All built-in stroke datasets, styles, icons, and system font stacks are bundled locally with zero external runtime network requests. A build-generated Service Worker (`sw.js`) and Web App Manifest (`manifest.webmanifest`) precache the app shell for offline use (excluding `/api/` routes), use network-first navigation when online, clear old versioned caches automatically, and reload on Service Worker upgrades.
- **Built-in Multi-Language Datasets:**
  - **Japanese:** Complete charts for **Hiragana** (46), **Katakana** (46), and daily-use **Kanji** (45) powered by KanjiVG stroke-order paths.
  - **Thai & Hindi:** Built-in charts for **Thai** (44 consonants) and **Hindi** (vowels, consonants, and combinations) rendered and validated via font superimposition. *(Thai and Hindi are disabled by default in standalone mode and can be toggled on by an Admin in Classroom Mode.)*
- **Four Difficulty Levels & Auto-Smoothing:** Switch between **Easy**, **Medium**, **Strict**, and **Mastery** from the login screen, toolbar stepper, or Profile page (with the active difficulty badge shown on the active **Practice** / **Profile** tab pill). **Easy** and **Medium** automatically smooth hand-drawn strokes, while **Strict** and **Mastery** evaluate raw curves. Progress and unlocked stages are tracked separately per difficulty.
- **Gamified Stage Progression & Feedback:** Characters ahead stay locked until earlier ones are completed, with a pop-up prompt when clicking a locked character. Mismatches show a **Retry** pop-up until your first match on a character; succeeding plays a continuous confetti celebration and offers a one-time **Keep Practicing** / **Move Forward** modal before entering practice mode.
- **Offline User-Name Profiles & Browser User List (Standalone Mode):** Log in or switch between local browser users using only a **User name** (no password). Progress is persisted locally in both `localStorage` and `IndexedDB` (with `navigator.storage.persist()` and cross-tab sync).
- **Classroom Mode (Optional Node.js + SQLite Backend):**
  - **Admin / Teacher Dashboard:** Toggle built-in languages (**Japanese**, **Thai**, **Hindi**) on/off (with at least one language always enabled), create or edit custom languages with adaptive script/category tabs (prefilled with *Vowels, Consonants*), and manually author or override character strokes for both **custom and built-in languages** using the interactive **Stroke Editor** (converts drawn strokes to `109×109` SVG paths with editable stroke numbers, live guide preview, and reset-to-default for built-in overrides).
  - **Share & Import Stroke Datasets:** Export custom languages and strokes as shareable `.json` files (with author, dataset name, institution, and notes) and import shared stroke files directly into Classroom Mode.
  - **Student Management & Progress:** Create student accounts (username + PIN/password), assign enabled/custom languages per student, reset progress, and inspect per-student and per-character accuracy.
  - **Offline-Resilient Sync:** Students' practice saves locally immediately and syncs to SQLite, queuing updates in `localStorage` if offline and flushing automatically when reconnected.
- **Collapsible Writing Tools Dock & Quick Canvas Actions:** A 2×2 **Brush & Ink** side dock (**2B Pencil**, **Calligraphy Brush**, **Ballpoint Pen**, **Felt Marker**, tip sizes, and ink colors) that starts collapsed on small viewports, alongside top-left floating icon-only **Undo** and **Clear** buttons on the canvas.
- **Stroke-Order Guide Animation & Practice Grids:** Animated stroke-by-stroke playback with moving directional indicator, numbered stroke order, speed toggle (`Normal` / `Slow`), replay (`Space`), per-stroke step buttons, and switchable crosshair (`十字リーダー`), 4×4 quad, or blank grids.
- **Automatic Touch Screen & Mobile Support:** Detects touch capability (`ontouchstart`, `navigator.maxTouchPoints`, `(pointer: coarse)`) and binds native `touch*` listeners on touch devices or `mouse*` listeners on desktop (with a manual toggle for hybrid devices), and adapts cleanly down to `375px` mobile viewports.

---

## Prerequisites

- **Standalone / Static Mode:** Node.js 18+ and npm.
- **Classroom Server Mode:** **Node.js 24+** (uses Node's built-in `node:sqlite`, `node:http`, and `node:crypto` — no native compilation or extra database packages required).

Install dependencies once:

```bash
npm install
```

---

## Setup Without Backend (Standalone / Offline Mode)

Use this mode if you only want the standard offline stroke practice app with local browser profiles (for example, on GitHub Pages or local static preview).

### Local Development

```bash
npm run dev
```

Open the URL printed by Vite (typically `http://localhost:5173`). Because no backend is running on `/api/health`, the app automatically runs in standard local-user mode and does not load the Admin UI bundle.

### Production Build & Static Preview

```bash
npm run build
npm run preview
```

### Deploying to GitHub Pages

1. Push this repository to GitHub with `main` as the default branch.
2. In your GitHub repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) automatically runs tests, builds `./dist` with relative asset paths (`base: './'`) and an offline Service Worker (`./sw.js`), and deploys to GitHub Pages.

> **Note:** GitHub Pages is static hosting only and does not run the Node.js classroom server. When deployed there, the app automatically serves the standard offline stroke practice app.

---

## Setup With Backend (Hosted Classroom Mode)

Use this mode to host Learn2Write on a server (local PC, school server, Raspberry Pi, or VPS/cloud VM with persistent disk) for teachers and students.

### 1. Environment Variables

Copy `.env.example` to `.env` and customize as needed (`server/index.mjs` loads `.env` automatically on startup):

```bash
cp .env.example .env
```

All environment variables are optional; defaults are shown below:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port the server listens on |
| `HOST` | `0.0.0.0` | Network interface to bind |
| `CLASSROOM_DB_PATH` | `./data/classroom.sqlite` | Path to the SQLite database file |
| `CLASSROOM_ADMIN_USER` | `admin` | Initial admin username (seeded on first run) |
| `CLASSROOM_ADMIN_NAME` | `Teacher Admin` | Initial admin display name |
| `CLASSROOM_ADMIN_PASSWORD` | `admin123` | Initial admin password (**change this in production**) |

### 2. Production Start (Single Server)

Build the frontend and start the Node.js + SQLite server:

```bash
CLASSROOM_ADMIN_PASSWORD=your-strong-password npm start
```

This runs `npm run build` and starts `node server/index.mjs`, serving both the compiled frontend (`./dist`) and `/api/*` endpoints at `http://localhost:3001`.

To start the server without rebuilding:

```bash
CLASSROOM_ADMIN_PASSWORD=your-strong-password npm run server
```

### 3. Development Mode (Frontend + Backend)

Run the backend server and Vite dev server in two terminals (`vite.config.ts` automatically proxies `/api` requests to `http://localhost:3001`):

```bash
# Terminal 1: Start the Classroom API + SQLite server
npm run server

# Terminal 2: Start Vite with HMR
npm run dev
```

Open the Vite URL (`http://localhost:5173`).

### 4. Using Classroom Mode

1. **Teacher / Admin Login:** Sign in with your admin username and password (`admin` / `admin123` by default).
2. **Open Admin Dashboard:** Click **Admin** in the top navigation bar.
3. **Manage Languages & Draw Strokes:**
   - Toggle built-in languages (**Japanese**, **Thai**, **Hindi**) on or off (at least one language always remains enabled).
   - Click any built-in or custom language to browse its characters and edit or reset strokes. Only edited built-in characters are stored as overrides in SQLite.
   - Create a custom language (e.g. *Greek*, *Malayalam*) with optional comma-separated script tabs (e.g. `Vowels, Consonants`).
   - Select the language and click **Add Character & Strokes** to draw each stroke in order on the canvas, adjust stroke order or stroke number positions, preview the guide animation, and save.
4. **Add Students & Assign Languages:**
   - In the **Students** tab, create student accounts with a display name, username, and PIN/password, and choose which languages they can access.
   - Students sign in on the same login screen using their username and PIN/password, practice the assigned characters, and their progress syncs to SQLite.
5. **View Progress:** Use the **Progress** tab in Admin to view each student's practiced characters, total attempts, matches, accuracy, and per-character breakdown.

*(If a user on the Classroom login screen clicks **Use Offline Local Mode instead**, they can still practice locally in the browser without logging into the server.)*

---

## Testing & Scripts

```bash
npm test          # Runs Node server integration tests (server/classroom.test.mjs) + Vitest suite
npm run build     # Type-checks (tsc -b) and builds production bundle + Service Worker into ./dist
npm run dev       # Starts Vite development server
npm run preview   # Previews the production static build locally
npm run server    # Starts the Classroom Node.js + SQLite server (serves ./dist and /api/*)
npm start         # Builds ./dist and starts the Classroom server
```

---

## Attribution

Japanese stroke order vector data is sourced from [KanjiVG](https://kanjivg.tagaini.net/) under the Creative Commons Attribution-Share Alike 3.0 license.
