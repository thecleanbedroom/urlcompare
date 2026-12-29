import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        environment: 'node',
        globalSetup: './tests/global-setup.ts',
        env: {
            VITEST: 'true',
            DATABASE_URL: 'file:./db/test.db',
        },
    },
})
