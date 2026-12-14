const {defineConfig, devices} = require('@playwright/test');

const PORT = Number(process.env.PORT) || 8790;

module.exports = defineConfig({
    testDir: './tests',
    outputDir: './test-results',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: process.env.CI ? [['list'], ['html', {open: 'never'}]] : 'list',
    use: {
        baseURL: `http://localhost:${PORT}`,
        trace: 'off',
        // where Chromium is installed already (e.g. a container image), instead of 'npx playwright install'
        launchOptions: process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {}
    },
    projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}],
    webServer: {
        command: 'node server.js',
        url: `http://localhost:${PORT}/index.html`,
        reuseExistingServer: !process.env.CI,
        env: {PORT: String(PORT)}
    }
});
