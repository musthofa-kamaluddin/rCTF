<div align="center">

# <picture><source media="(prefers-color-scheme: dark)" srcset="apps/docs/public/static/banner-dark.svg" /><img alt="rCTF LKS Gresik 2027" src="apps/docs/public/static/banner-light.svg" /></picture>

**Customized rCTF Platform for LKS Kabupaten Gresik 2027: Cyber Security CTF**

[![Bun](https://img.shields.io/badge/runtime-Bun-f9f1e1?style=flat-square&logo=bun&logoColor=14151a)](https://bun.sh)
[![SvelteKit](https://img.shields.io/badge/web-SvelteKit-ff3e00?style=flat-square&logo=svelte&logoColor=white)](https://svelte.dev)
[![Docker](https://img.shields.io/badge/deploy-Docker%20Compose-2496ed?style=flat-square&logo=docker&logoColor=white)](https://docs.docker.com/compose/)
[![Three.js](https://img.shields.io/badge/galaxy-Three.js%203D-000000?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org)

</div>

This repository is a customized production distribution of [rCTF](https://github.com/otter-sec/rctf) tailored for the **Lomba Kompetensi Siswa (LKS) Kabupaten Gresik 2027** Cyber Security Capture The Flag (CTF) competition.

It builds on [ardhptr21/rctf](https://github.com/ardhptr21/rctf) and selectively integrates a real-time 3D Galaxy scoreboard adapted from [Ramdhanisheva/RCTF-Galaxy](https://github.com/Ramdhanisheva/RCTF-Galaxy), along with competition-specific authentication, deployment isolation, and security hardening.

---

## Key Customizations

- **Galaxy 3D Live Visualizer (`/galaxy`):**
  - Real-time 3D fleet and planet visualization built with Three.js and Server-Sent Events (`/api/v1/galaxy/events` and `/api/v1/galaxy/teams`).
  - Scoreboard freeze-aware data and live solve event broadcasting (admin solves excluded).
  - Normalized competition planets (`Web`, `Reverse`, `Forensic`) with automatic category aliasing (e.g. `webex`, `rev`, `forensics`).
  - Dynamic canvas label sizing so long school/team names are never truncated.
  - Safe DOM construction (`textContent` / `createElement`) in the leaderboard HUD to prevent stored XSS.
- **Short Team Login Codes:**
  - Extended `/api/v1/auth/login` (`getUserByJoinToken`) so participants can sign in using short team login codes (such as `LKS-XXXX-XXXX`) in addition to standard rCTF login tokens.
- **Clean Competition Build:**
  - Removed dummy seed scripts and mock data (`apps/cli/src/commands/seed`) for a clean production database setup.
- **Isolated & Hardened Docker Deployment:**
  - Dedicated Compose project (`rctf-lks`) and isolated network (`rctf_lks_network`) so multiple rCTF instances can coexist on the same host.
  - Binds to `127.0.0.1:8081:80` by default, intended to sit behind Cloudflare Tunnel or a reverse proxy so origin headers (`CF-Connecting-IP`) cannot be spoofed directly.
  - Custom Nginx configuration (`deploy/rctf/nginx.conf`) with SSE proxying, dedicated CSP for `/galaxy.html`, favicon rewrites, and IPv4-only listener compatibility.
- **Non-HTTPS UUID Fallback:**
  - Added `apps/web/src/lib/utils/uuid.ts` to avoid `crypto.randomUUID()` errors in non-secure HTTP contexts during local testing.

---

## Competition Scope

- **Format:** Jeopardy-Style CTF with Dynamic Scoring
- **Categories:** Web Exploitation, Reverse Engineering, Digital Forensics
- **Flag Format:** `LKS{...}`

---

## Production Deployment (Docker Compose)

### 1. Clone the repository

```sh
git clone https://github.com/musthofa-kamaluddin/rCTF.git
cd rCTF
```

### 2. Configure environment variables

Create a `.env` file in the repository root (already gitignored):

```env
RCTF_DATABASE_PASSWORD=change_me_strong_pg_password
RCTF_REDIS_PASSWORD=change_me_strong_redis_password
RCTF_BIND_ADDR=127.0.0.1
RCTF_HOST_PORT=8081
```

### 3. Configure `rctf.d/`

Create YAML configuration files inside `rctf.d/` (all files inside `rctf.d/` are gitignored).

<details>
<summary>Example <code>rctf.d/01-ui.yaml</code>, <code>02-ctf.yaml</code>, and <code>03-db.yaml</code></summary>

**`rctf.d/01-ui.yaml`**

```yml
ctfName: LKS Gresik 2027 CTF
flagFormatPlaceholder: 'LKS{...}'
homeContent: |-
  # LKS Gresik 2027: Cyber Security CTF

  Welcome to the official CTF platform.

  <timer></timer>
```

**`rctf.d/02-ctf.yaml`**

```yml
origin: https://your-ctf-domain.example
proxy:
  cloudflare: true
divisions:
  open: Open
tokenKey: '<generate-32-byte-base64-key>'
startTime: 1797905846165
endTime: 1798510646165
```

**`rctf.d/03-db.yaml`**

```yml
database:
  sql:
    host: postgres
    user: rctf
    database: rctf
  redis:
    host: redis
  migrate: before
```

</details>

Generate a strong `tokenKey` with:

```sh
openssl rand -base64 32
```

### 4. Build and start

```sh
docker compose up -d --build
```

Expose `http://127.0.0.1:8081` through Cloudflare Tunnel (`cloudflared`) or an upstream reverse proxy with TLS.

### 5. Create an Admin Account

```sh
docker compose exec rctf rctf user create-admin "Admin" --email admin@example.com
```

---

## Local Development

Requires [Bun v1.0+](https://bun.sh/) and Docker.

1. Install dependencies:

   ```sh
   bun i
   ```

2. Start PostgreSQL and Redis for development:

   ```sh
   docker compose -f compose.dev.yml up -d
   ```

3. Create `rctf.d/00-development.yaml`:

   <details>
   <summary>Development config example</summary>

   ```yml
   ctfName: rCTF Development
   meta:
     description: 'Local development instance'
     imageUrl: 'http://127.0.0.1:5173'
   homeContent: "Local development CTF.\n\n<timer></timer>"

   origin: http://127.0.0.1:5173
   divisions:
     open: Open
   tokenKey: AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=
   startTime: 0
   endTime: 99999999999999

   database:
     sql:
       host: 127.0.0.1
       port: 5432
       user: rctf
       password: DO_NOT_USE_ME
       database: rctf
     redis:
       host: 127.0.0.1
       port: 6379
       password: DO_NOT_USE_ME
     migrate: before
   ```

   </details>

4. Start the dev server:

   ```sh
   bun dev
   ```

---

## Repository Structure

| Path          | Description                                                                               |
| ------------- | ----------------------------------------------------------------------------------------- |
| `apps/api`    | Hono + Bun backend API, auth (including short code login), and Galaxy SSE endpoints       |
| `apps/web`    | SvelteKit frontend, `/galaxy` wrapper route, and `static/galaxy.html` Three.js visualizer |
| `apps/cli`    | Administrative CLI for managing users, challenges, and instances                          |
| `deploy/rctf` | Production Dockerfile, Supervisor config, and Nginx reverse proxy rules                   |
| `packages/`   | Shared config, database schema/migrations, dynamic scoring, and types                     |

---

## Credits & Upstream

- Upstream platform: [otter-sec/rctf](https://github.com/otter-sec/rctf) ([Documentation](https://rctf.osec.io))
- Base fork: [ardhptr21/rctf](https://github.com/ardhptr21/rctf)
- Galaxy 3D inspiration: [Ramdhanisheva/RCTF-Galaxy](https://github.com/Ramdhanisheva/RCTF-Galaxy)
