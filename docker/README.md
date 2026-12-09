# Running tsps with Docker

One container runs the game server and the browser client. You need nothing installed
apart from Docker and git: the image brings its own Node.js, and the OSRS game cache
downloads by itself the first time the server starts.

## What you need

- **Docker** with Compose:
  - Windows or macOS: [Docker Desktop](https://www.docker.com/products/docker-desktop/).
  - Linux: Docker Engine plus the Compose plugin
    ([install guide](https://docs.docker.com/engine/install/)).
  - Check it works: `docker compose version`.
- **git**.
- A few GB of free disk space for the image and the cache. The first build takes a while.
- Free ports **3000**, **49598** and **49600** (see [Changing the ports](#changing-the-ports)).

## Start it

```bash
git clone -b docker-setup https://github.com/mikewanders/tsps.git
cd tsps
cp docker/.env.example .env     # then edit .env: put your username in DEV_USERNAME
docker compose up -d --build
```

On Windows PowerShell, use `copy docker\.env.example .env` for the second-to-last line.

The first start downloads the game cache, about 450 MB. Follow it with:

```bash
docker compose logs -f
```

When the log shows `client websocket listening on 49598`, open <http://localhost:3000>. Log in with any
username and password: the account is made the first time you log in. Log in with the
name you put in `DEV_USERNAME` to get admin rights. Type `::commands` in game to list the
commands.

### Playing from other devices

Other computers and phones on your network can play at `http://<this-machine's-ip>:3000`.
The client connects back to whatever address the page was opened from, so no extra setup
is needed. Your firewall must allow ports 3000 and 49598.

## The world config page

The world config page changes the XP rate, turns plugins on and off, and edits other
world settings.

1. Set `WORLD_ADMIN_TOKEN` in `.env` to a random value of at least 24 characters, for example
   from `openssl rand -hex 16`.
2. Apply it with `docker compose up -d`.
3. Open `http://<server-ip>:49600/?token=<your token>`.

The page's **Apply** button restarts the server with the new settings. They are kept
in the `config` volume, so they survive updates.

## Everyday commands

Run these in the `tsps` folder.

| Task | Command |
| --- | --- |
| Update to the latest code | `git pull && docker compose up -d --build` |
| Stop the server | `docker compose stop` |
| Start it again | `docker compose start` |
| Restart it | `docker compose restart` |
| Follow the log | `docker compose logs -f` |
| Open a shell inside it | `docker compose exec tsps bash` |

## Where your data lives

Everything that must survive an update is in Docker volumes, not in the image.
Rebuilding the image does not touch them.

| Volume | Holds |
| --- | --- |
| `saves` | accounts and characters |
| `caches` | the downloaded OSRS cache |
| `config` | settings saved by the world config page |
| `map-edits` | map editor saves (see below) |
| `logs` | server logs |

Docker prefixes each name with the folder name, e.g. `tsps_saves`.

**Back up the characters:**

```bash
docker compose exec tsps tar -czf - -C /app/server/data saves > saves-backup.tgz
```

> `docker compose down -v` **deletes every volume**: all accounts, characters and
> settings. Plain `docker compose down` keeps them.

## Map editor saves

The map editor (`?edit` on the client URL) saves into a folder on the computer that runs the
browser, `server/data/map-edits` in your checkout. To send those saves to a Docker server on
another machine, run this from Windows PowerShell in the checkout:

```powershell
powershell -ExecutionPolicy Bypass -File docker\push-map-edits.ps1 -Server user@server-ip
```

It copies them over SSH into the `map-edits` volume and restarts the server.
- `-NoRestart` copies them without restarting.
- `-RemoteDir` points at the checkout on the server if it isn't `~/tsps`.

The script's header explains `-IncludeWorldSettings`.

## Changing the ports

If something else already uses one of the ports, change the left-hand number of its line under
`ports:` in `docker-compose.yml`. For example, `"8080:3000"` serves the client on port 8080.
The game websocket (49598) must keep the same number on both sides, because the client
connects to it directly.
