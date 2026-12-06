// Exits 0 only when Playwright can launch its Chromium; quality-gates probes
// with it before a check that requires the browser.
import { chromium } from 'playwright'
await (await chromium.launch()).close()
