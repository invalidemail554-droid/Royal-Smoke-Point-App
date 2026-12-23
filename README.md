# Royal Smoke Point — Offline Wholesale Ledger App

100% offline single-device Android ledger app built with **React + Vite + TypeScript + Capacitor**.

## Quick Preview (On PC)
```bash
npm install
npm run dev
```

## Build Installable Android APK (GitHub Actions — Recommended)
1. Push **only** the contents of `GR Bhaiia Build` to a GitHub repository (do **NOT** upload `Key Calculator`).
2. Open the **Actions** tab on GitHub.
3. Wait ~4–6 minutes for **Build Android APK** to finish.
4. Download the artifact **`Royal-Smoke-Point-APK`** (`app-debug.apk`) and install on Android.

## Exact Monthly Billing Cycle Rule
- `cycle_id = "YYYY-MM"` (e.g. `2027-01`) unlocks **`2027-01-15 → 2027-02-14`**.
- Daily reminder banner + Android 13+ local notification runs from the **7th through 14th** until renewed.
- Pre-expiry advance renewal is always accessible inside **Admin Panel → License**.
- Even while locked, **Read-Only Backup Export** remains accessible.

## Developer Key Calculator
Located separately outside this folder at `../Key Calculator/index.html` (never bundled in the client APK).
