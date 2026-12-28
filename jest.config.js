const nextJest = require('next/jest')

/** @type {import('jest').Config} */
const createJestConfig = nextJest({
  // Provide the path to your Next.js app to load next.config.js and .env files
  dir: './',
})

// Add any custom config to be passed to Jest
const config = {
  coverageProvider: 'v8',
  testEnvironment: 'node',
  moduleNameMapper: {
    // Handle module aliases (this will be automatically configured for you based on your tsconfig.json paths)
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testMatch: [
    '<rootDir>/src/**/__tests__/**/*.{js,jsx,ts,tsx}',
    '<rootDir>/src/**/*.{test,spec}.{js,jsx,ts,tsx}',
  ],
}

// createJestConfig is exported this way to ensure that next/jest can load the Next.js config which is async
module.exports = async () => {
  const nextConfig = await createJestConfig(config)()
  // jose and postgres ship ES modules only. Jest must transform them, but next/jest skips all of node_modules.
  return {
    ...nextConfig,
    transformIgnorePatterns: [
      '/node_modules/(?!(jose|postgres)/)',
      ...nextConfig.transformIgnorePatterns.filter((p) => !p.startsWith('/node_modules/')),
    ],
  }
}