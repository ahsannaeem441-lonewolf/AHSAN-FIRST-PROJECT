# VigilaTrack — Global PhD & Scholarship Tracker (Pharmacovigilance)

An offline-first, mobile-friendly **Progressive Web App (PWA)** built specifically for **MPhil graduates with a thesis on Pharmacovigilance**, covering **36 curated global PhD & scholarship targets** plus **live search across 100,000+ universities worldwide** via the free OpenAlex API.

## Quick Start on Windows
Double-click **`index.html`** to open it in Chrome, Edge, or Firefox (no installation needed).

---

## Install on Your Google Pixel 7 Pro

### Option A — Fastest Installable App (Recommended PWA, 2 minutes)
1. Deploy this folder to any free HTTPS host:
   - **Netlify Drop:** drag & drop this folder onto https://app.netlify.com/drop
   - *or* **GitHub Pages:** upload to a GitHub repo → Settings → Pages → Deploy from `main`.
2. Open that HTTPS link in **Chrome on your Google Pixel 7 Pro**.
3. Tap **"Install App"** (or Chrome menu `⋮` → **Add to Home screen / Install app**).
4. VigilaTrack installs with its own launcher icon, full-screen standalone view, bottom mobile navigation bar, offline cache, and daily internet sync!

### Option B — Real `.apk` Setup File (Cloud Build — No Android Studio Needed!)
Because this Windows PC doesn't have Java, Gradle, or Android SDK installed, a native `.apk` cannot be compiled locally here. Instead, a ready-to-run cloud builder is included:
1. Create a free GitHub repository and upload all files from this folder (including `.github/workflows/build-apk.yml` and `capacitor.config.json`).
2. Open the **Actions** tab on GitHub → wait ~3 minutes for **Build Android APK (Pixel 7 Pro)** to finish.
3. Download **`VigilaTrack-Android-APK`** (contains `app-debug.apk`).
4. Copy `app-debug.apk` to your Google Pixel 7 Pro and tap it to install (allow "Install unknown apps" once for your Files app).

---

## Pre-Loaded Global Coverage (36 Targets + 100,000+ Live!)
- **Europe (14):** France (Bordeaux Eiffel), Sweden (Uppsala / KI WHO UMC), Netherlands (Utrecht UIPS / Erasmus MC), Belgium (KU Leuven / UGent FWO), Germany (Charité, LMU, Heidelberg DAAD), Denmark (SDU / UCPH), EU-Wide (MSCA / EURAXESS), Italy (Bologna, Verona, Milan), Switzerland (Basel, ETH Zurich ESKAS).
- **Asia & China (8):** China (Zhejiang Univ. `#10335`, China Pharmaceutical Univ. `#10316`, Fudan `#10246`, Peking Univ.), South Korea (SNU GKS-G), Singapore (NUS SINGA), Japan (UTokyo / Kyoto Univ. MEXT), Hong Kong (HKU CSMPR & CUHK HKPFS).
- **UK (3):** Oxford (Clarendon), Cambridge (Gates Cambridge), LSHTM (Commonwealth / MRC DTP).
- **North America (5):** Harvard, Johns Hopkins, UNC Chapel Hill, McGill, UBC.
- **Australia & New Zealand (3):** Monash (RTP), University of Sydney (RTP), University of Otago.
- **Middle East & Turkey (3):** KAUST, Türkiye Bursları, King Saud University.
- **World Explorer (Live):** Search **100,000+ real universities** in every country on Earth (OpenAlex API, free & no key), browse **newest daily pharmacovigilance papers & active PIs**, and open one-tap official live scholarship portals.

## Honest Note on Daily Internet Search
- **Auto-fetches daily automatically:** Newest global pharmacovigilance/drug safety research papers & active supervisors via OpenAlex, **plus** any optional HTTPS JSON deadlines feed URL you configure under **Reminders & Data → Live Internet Sync**.
- **Verify official PDF deadlines:** Because individual university websites and embassies publish changing PDFs/pages with no single worldwide deadline API, every entry links directly to its official portal + live Google deadline search for instant verification.
