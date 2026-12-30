# OUROBOROS DATABASE — Terminal Archive

An immersive monochrome, government-database-style archive terminal for **The Ouroboros Database**, featuring a multi-pane HUD (Archive Index Rail, Dossier Reader & CLI Shell, Optical Video Viewport, Persistent Audio Deck), 5 dynamic clearance tiers (`Administrator` → `Visitor`), structured metadata tables, collapsible section TOCs, clearance-safe backlinks, optical plate lightbox, and mobile/tablet responsive drawer navigation.

## Cloud Deployment (GitHub Pages)

This repository includes an automated GitHub Actions workflow ([`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml)) that builds the standalone static archive (`npm run build:pages`) and publishes it to GitHub Pages on every push to `main`.

## Local Development

```bash
npm install
npm --prefix server install
npm --prefix client install
npm run dev
```

- **Frontend:** Vite + React + TypeScript (`http://localhost:5173`)
- **Backend:** Express + TypeScript (`http://localhost:3001`)
- **Tests:** `npm test` (`19` Vitest suites) and `python3 -m unittest discover -s tests/e2e -v` (`91` Playwright/API E2E tests)
- **Static Pages Build:** `npm run build:pages` → outputs `client/dist-pages/`
