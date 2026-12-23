import { defineConfig, devices } from "@playwright/test"

export default defineConfig({
  testDir: "test",
  testMatch: "*.e2e.ts",
  fullyParallel: true,
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:4173/" },
  // BASE_URL points the same tests at the live site.
  webServer: process.env.BASE_URL
    ? undefined
    : { command: "npm run preview", url: "http://localhost:4173/", reuseExistingServer: true },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"] },
    { name: "firefox", use: devices["Desktop Firefox"] },
    { name: "webkit", use: devices["Desktop Safari"] },
    { name: "iphone", use: devices["iPhone 15"] },
  ],
})
