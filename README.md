````markdown
# Leek Wars Auto Fight Bot

This is a Node.js script that logs into [Leek Wars](https://leekwars.com), 
fetches available opponents, and automatically launches solo and farmer fights 
for your leeks.

⚠️ **Disclaimer:** Use responsibly. Automating actions may be against the 
game’s rules — check before running this on your main account.

---

## Requirements

- **Node.js** v18+  
- **npm** (comes with Node)

---

## Installation

Clone or download this project, then install dependencies:

```bash
npm install
````

Dependencies used:

* [`axios`](https://www.npmjs.com/package/axios) – HTTP requests
* [`axios-cookiejar-support`](https://www.npmjs.com/package/axios-cookiejar-support) – keep session cookies
* [`tough-cookie`](https://www.npmjs.com/package/tough-cookie) – cookie jar
* [`dotenv`](https://www.npmjs.com/package/dotenv) – load environment variables

---

## Configuration

Edit the **`.env`** file in the project root with your credentials:

```ini
LEEKWARS_LOGIN=your_login
LEEKWARS_PASSWORD=your_password

# Optional settings
MAX_FIGHTS_PER_LEEK=10
MAX_FARMER_FIGHTS=5
SLEEP_MS_BETWEEN_CALLS=1500
DEBUG=false
```

* `LEEKWARS_LOGIN` / `LEEKWARS_PASSWORD`: your Leek Wars account credentials
* `MAX_FIGHTS_PER_LEEK`: how many solo fights to launch per leek (default: 10)
* `MAX_FARMER_FIGHTS`: how many farmer fights to launch in total (default: 5)
* `SLEEP_MS_BETWEEN_CALLS`: delay (ms) between API calls (default: 1500)
* `DEBUG`: set to `true` to dump API payloads for debugging

---

## Usage

Run the script with Node:

```bash
node auto_fight.js
```

Expected output:

```
Logging in…
Logged in as YourFarmer (id=12345)
Found 2 leeks.

=== Leek MyLeek (123) ===
Starting solo fight 1/10 vs EnemyLeek (id=999, talent=80)
Solo fight started! fightId=49012345
...
No solo fights left for this leek.

Starting farmer fight 1/5 vs farmer OtherFarmer (id=456, talent=150) with leeks 123, 124
Farmer fight started! fightId=49012399

Done.
```

---

## Notes

* Solo fights are limited per leek per day (default 40 on the site).
* Farmer fights are limited per farmer per day (default 5).
* If you see “no fights left,” it means your quota for the day is exhausted.
* If `DEBUG=true`, the script will print the raw API JSON so you can see
  exactly what the server returned.

---

## License

MIT – do whatever you want, but at your own risk.
