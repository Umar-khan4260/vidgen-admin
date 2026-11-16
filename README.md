# VidGen AI — Admin Dashboard

A modern web management dashboard for **VidGen AI** built with **Next.js 16 (App Router)**, **TypeScript**, **Tailwind CSS**, and **Firebase Admin SDK**. It provides management over AI models, user credit balances, subscription plans, and system transactions.

---

## 🚀 Features

- 👥 **User Management:** View registered users, check real-time credit balances, view task history, and manually adjust credits.
- ⚙️ **AI Models Catalog:** Enable / disable specific models dynamically (Text-to-Image, Text-to-Video, Image-to-Video, 3D, etc.) without redeploying backend or app.
- 💳 **Subscription Plans:** Monitor and manage weekly, monthly, and lifetime subscription pricing tiers.
- 📊 **Transaction History:** Real-time visibility into user credit transactions, KIE deductions, and Apple IAP activations.
- 🔐 **Secure Session Auth:** Hardened server-side session authentication with iron-session / encrypted JWT cookies.

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| **Framework** | Next.js 16 (App Router) |
| **Language** | TypeScript |
| **Styling** | Tailwind CSS v4 |
| **Database** | Firebase Firestore (via `firebase-admin`) |
| **Authentication** | Custom Admin Email / Password with secure session cookie |
| **Container** | Docker + Docker Compose (`node:22-alpine`) |

---

## 📁 Project Structure

```
vidgen-admin/
├── app/                  # Next.js App Router (pages & server actions)
│   ├── (dashboard)/      # Protected dashboard routes (users, models, plans...)
│   ├── login/            # Admin login screen
│   └── globals.css       # Global styling & Tailwind directives
├── lib/                  # Shared utilities, Firebase Admin SDK init, auth helpers
├── public/               # Static assets & brand logos
├── middleware.ts         # Edge session check & route guard
├── docker-compose.yml    # Single-file production Docker configuration
├── .env.local            # Environment variables & secrets (NOT in git)
└── package.json
```

---

## 🐳 Docker Deployment (VPS Production Guide)

The admin panel runs inside an isolated Docker container configured entirely via `docker-compose.yml`. No external `Dockerfile` is required.

### 1. Prerequisites on VPS
Ensure the VPS has:
- **Docker** (`>= 24.0`)
- **Docker Compose** (`>= v2.0`)
- Port `3000` (or your chosen custom `PORT`) open in the firewall.

---

### 2. Deployment Steps

#### Step 1: Copy or Clone project to VPS
```bash
# Example VPS path:
mkdir -p /opt/vidgen
cd /opt/vidgen
git clone https://gitlab.com/Umar-khan4260/vidgen-admin.git
cd vidgen-admin
```

#### Step 2: Add the `.env.local` file
Paste the `.env.local` file directly into the `vidgen-admin/` root directory:
```bash
nano .env.local
```
*(Save and exit with `Ctrl + O`, `Enter`, `Ctrl + X`)*.

Copy `.env.local` to `.env`:
```bash
cp .env.local .env
```

> [!IMPORTANT]
> **Why `cp .env.local .env` is required:**
> Docker Compose reads environment variables for port binding **strictly from `.env`** (Docker ignores `.env.local` during port mapping). 
> Copying it to `.env` ensures Docker Compose binds to your custom `PORT` (e.g. `3014`) on the host.
> Alternatively, you can run: `docker compose --env-file .env.local up -d` without copying.

Verify your `.env.local` / `.env` contains:
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- `ADMIN_EMAIL` and `ADMIN_PASSWORD` (used to log in)
- `ADMIN_SESSION_SECRET` (minimum 32-character encryption secret)
- `PORT=3014` (or your chosen custom port)

---

#### Step 3: Start the Container
Run Docker Compose in detached mode:
```bash
docker compose up -d
```
*(If you did not copy to `.env`, run: `docker compose --env-file .env.local up -d`)*.

Docker Compose will automatically:
1. Pull the official `node:22-alpine` image
2. Install all dependencies inside the container
3. Build the Next.js production bundle
4. Launch the Next.js production server
5. Run automated container health checks (`/login` route test)

---

### 3. Monitoring & Management Commands

#### View live logs:
```bash
docker compose logs -f admin
```

#### Check container health status:
```bash
docker compose ps
# Status should show: Up (healthy)
```

#### Restart the container:
```bash
docker compose down && docker compose up -d
```

#### Rebuild after pulling new code:
```bash
git pull
docker compose down
docker compose up -d --build
```

---

## 🌐 Nginx Reverse Proxy & SSL Setup (Optional)

To serve the dashboard behind a domain (e.g., `admin.sunztech.com`) with HTTPS, ensure `proxy_pass` matches your configured `PORT` (e.g. `3014`):

```nginx
server {
    server_name admin.sunztech.com;

    location / {
        proxy_pass http://127.0.0.1:3014;    # match with your PORT in .env
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable SSL via Let's Encrypt Certbot:
```bash
sudo certbot --nginx -d admin.sunztech.com
```

---

## 💻 Local Development (without Docker)

If you need to run the admin dashboard locally on your development machine:

```bash
# 1. Install dependencies
npm install

# 2. Run Next.js dev server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 🔒 Security Best Practices

- **Never commit `.env.local` to git**: It contains the Firebase Admin private key and admin login credentials.
- Ensure `ADMIN_SESSION_SECRET` is unique and kept private.
- The `middleware.ts` guards all `/(dashboard)/*` routes and redirects unauthorized visitors to `/login`.
