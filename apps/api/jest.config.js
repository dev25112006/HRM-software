module.exports = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  transform: { '^.+\\.(t|j)s$': 'ts-jest' },
  collectCoverageFrom: ['**/*.(t|j)s'],
  coverageDirectory: '../coverage',
  testEnvironment: 'node',
  moduleNameMapper: {
    '^\\./subscription-pricing\\.js$': '<rootDir>/../../../packages/shared/src/subscription-pricing.ts',
    '^@hrm/shared$': '<rootDir>/../../../packages/shared/src/index.ts',
  },
};


