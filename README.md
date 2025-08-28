
# Leek Wars Auto Fight – Web UI

A local web dashboard to log into **Leek Wars**, fetch opponents, and automatically launch **solo** and/or **farmer** fights.
Includes live logs and a **Stop** button.

> ⚠️ Use responsibly. Automation might violate game rules. Check before using on your main account.

---

## Requirements

* **Node.js** v18 or newer
* **npm** (bundled with Node)
* macOS / Linux / Windows (UI runs in your browser)

---

## Installation

1. Clone or download this repository.
2. Install dependencies:

   ```bash
   npm install
   ```

---

## Usage

Start the app with:

```bash
npm start
```

* The server will start on **[http://localhost:3000](http://localhost:3000)** (or another port if you set `PORT`).
* Your default browser will open automatically.

---

## Environment Variables (optional)

You can create a `.env` file or set variables in your shell:

* `PORT` — change the server port (default: `3000`)
* `AUTO_OPEN=false` — prevent auto-opening the browser (you’ll need to open it manually at `http://localhost:PORT`)

---

## Using the UI

1. Open the dashboard (browser opens automatically unless disabled).
2. Enter your **Leek Wars login** and **password**.
3. Configure:

   * Solo fights per leek
   * Farmer fights total
   * Delay between calls (ms)
   * Mode: `Both`, `Solo only`, or `Farmer only`
4. Click **Run** to start.
5. Watch progress in the **Logs** panel.
6. Click **Stop** to cancel safely.
7. Click **Clear Logs** to reset the log panel.

---

## Stopping the Server

Press **Ctrl+C** in the terminal where the app is running.

---

## Troubleshooting

* **Port already in use** → set a different one:

  ```bash
  PORT=4000 npm start
  ```

  then open `http://localhost:4000`.

* **401 Unauthorized** → check your login/password by logging into the website.

* **No fights left** → you’ve hit the daily fight limit. Check the Garden on the site.

---

## License

MIT
