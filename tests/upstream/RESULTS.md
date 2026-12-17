# React v19.3.1 production test audit

Rebit runs its own renderer in Jest. The [test setup](../../README.md#upstream-react-tests) describes the flags, adapters and limitations. These counts measure the discovered tests. They cannot establish a percentage of application compatibility.

## Suite outcomes

| Group | Files | Passed | Failed | Skipped | Errors | Crashes | Timeouts |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Web | 161 | 150 | 0 | 11 | 0 | 0 | 0 |
| Other repository suites | 211 | 16 | 141 | 15 | 39 | 0 | 0 |
| Regression selection within web | 110 | 110 | 0 | 0 | 0 | 0 | 0 |
| Streaming, static rendering and resources within web | 8 | 8 | 0 | 0 | 0 | 0 | 0 |
| Image loading, async rendering, fragment refs and update batching within web | 4 | 4 | 0 | 0 | 0 | 0 | 0 |
| Error boundaries, forms and Suspense scheduling within web | 3 | 3 | 0 | 0 | 0 | 0 | 0 |

## Case outcomes

| Group | Passed with Jest assertions | Passed without Jest assertions | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| Web | 3575 | 370 | 0 | 470 |
| Other repository suites | 115 | 139 | 1810 | 465 |
| Regression selection within web | 2208 | 259 | 0 | 183 |
| Streaming, static rendering and resources within web | 402 | 4 | 0 | 18 |
| Image loading, async rendering, fragment refs and update batching within web | 145 | 10 | 0 | 4 |
| Error boundaries, forms and Suspense scheduling within web | 107 | 0 | 0 | 17 |

The web counts include the regression selection and all three subsets. Run the subsets with `bun run test:react:client`, `bun run test:react:streaming` or `bun run test:react:recovery`. Cases without Jest assertions include development diagnostics omitted in production. A suite that cannot start contributes no case results. A missing import in a test setup hook can fail every case in a suite.

## Image loading, async rendering, fragment refs and update batching

| Upstream file | Passed with Jest assertions | Passed without Jest assertions | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| [ReactDOMFiberAsync-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMFiberAsync-test.js) | 16 | 2 | 0 | 1 |
| [ReactDOMFragmentRefs-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMFragmentRefs-test.js) | 84 | 4 | 0 | 0 |
| [ReactDOMImageLoad-test.internal.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMImageLoad-test.internal.js) | 10 | 0 | 0 | 0 |
| [ReactUpdates-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactUpdates-test.js) | 35 | 4 | 0 | 3 |

## Error boundaries, forms and Suspense scheduling

| Upstream file | Passed with Jest assertions | Passed without Jest assertions | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: |
| [ReactDOMForm-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMForm-test.js) | 45 | 0 | 0 | 0 |
| [ReactErrorBoundaries-test.internal.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactErrorBoundaries-test.internal.js) | 50 | 0 | 0 | 0 |
| [ReactSuspense-test.internal.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-reconciler/src/__tests__/ReactSuspense-test.internal.js) | 12 | 0 | 0 | 17 |

## Failed or skipped web suites

Open a suite to read the pinned upstream test. Use the filename as the filter in `bun run test:react:web` to investigate it locally.

| Upstream file | Outcome | Failed cases | Passed cases | Skipped cases |
| --- | --- | ---: | ---: | ---: |
| [findDOMNodeFB-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/findDOMNodeFB-test.js) | skipped | 0 | 0 | 8 |
| [ReactDOMConsoleErrorReportingLegacy-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMConsoleErrorReportingLegacy-test.js) | skipped | 0 | 0 | 7 |
| [ReactDOMFizzSuspenseList-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMFizzSuspenseList-test.js) | skipped | 0 | 0 | 13 |
| [ReactDOMHydrationDiff-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMHydrationDiff-test.js) | skipped | 0 | 0 | 39 |
| [ReactDOMLegacyComponentTree-test.internal.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMLegacyComponentTree-test.internal.js) | skipped | 0 | 0 | 2 |
| [ReactDOMTestSelectors-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactDOMTestSelectors-test.js) | skipped | 0 | 0 | 37 |
| [ReactLegacyErrorBoundaries-test.internal.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactLegacyErrorBoundaries-test.internal.js) | skipped | 0 | 0 | 41 |
| [ReactLegacyRootWarnings-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactLegacyRootWarnings-test.js) | skipped | 0 | 0 | 1 |
| [ReactTestUtilsAct-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactTestUtilsAct-test.js) | skipped | 0 | 0 | 24 |
| [ReactTestUtilsActUnmockedScheduler-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/ReactTestUtilsActUnmockedScheduler-test.js) | skipped | 0 | 0 | 5 |
| [refsLegacy-test.js](https://github.com/facebook/react/blob/61aa00df822d0eb76d0362eb8b6fdd3527693efe/packages/react-dom/src/__tests__/refsLegacy-test.js) | skipped | 0 | 0 | 1 |

## Other repository suites

This group includes build and DevTools tests, private React internals, other renderers and tests of the development tools themselves. Missing imports such as `react-noop-renderer` can prevent these suites from exercising Rebit at all.

In this group, 1383 failed cases start with a missing-module error. This count excludes files that failed before Jest could run any cases.

| Most frequent missing imports | Failed cases |
| --- | ---: |
| `react-noop-renderer` | 670 |
| `react-test-renderer` | 153 |
| `react-reconciler/constants` | 125 |
| `react-devtools-shared/src/backend/fiber/shared/DevToolsFiberInternalReactConstants` | 108 |
| `react-noop-renderer/flight-server` | 83 |
| `react-native/Libraries/ReactPrivate/InitializeNativeFabricUIManager` | 37 |
| `source-map-support` | 24 |
| `acorn-loose` | 21 |

| Dependency or package group | Files | Passed | Skipped | Failed or blocked |
| --- | ---: | ---: | ---: | ---: |
| noop-renderer | 72 | 0 | 11 | 61 |
| babel | 3 | 1 | 0 | 2 |
| dom-event-testing-library | 1 | 1 | 0 | 0 |
| error-codes | 2 | 1 | 0 | 1 |
| eslint-plugin-react-hooks | 4 | 0 | 0 | 4 |
| eslint-rules | 5 | 0 | 0 | 5 |
| internal-test-utils | 2 | 1 | 0 | 1 |
| react-art | 1 | 0 | 0 | 1 |
| react-cache | 1 | 0 | 0 | 1 |
| react-client | 2 | 0 | 1 | 1 |
| react-debug-tools | 4 | 0 | 0 | 4 |
| react-devtools-cdt-mcp | 1 | 0 | 0 | 1 |
| react-devtools-extensions | 1 | 0 | 0 | 1 |
| react-devtools-facade | 1 | 0 | 0 | 1 |
| react-devtools-shared | 40 | 0 | 0 | 40 |
| react-is | 1 | 0 | 0 | 1 |
| react-markup | 2 | 2 | 0 | 0 |
| react-native-renderer | 5 | 0 | 0 | 5 |
| react-refresh | 4 | 2 | 0 | 2 |
| react-server | 3 | 0 | 0 | 3 |
| react-server-dom-fb | 1 | 0 | 0 | 1 |
| react-server-dom-turbopack | 6 | 0 | 0 | 6 |
| react-server-dom-webpack | 9 | 0 | 0 | 9 |
| react-test-renderer | 6 | 1 | 1 | 4 |
| scheduler | 6 | 5 | 0 | 1 |
| shared | 6 | 1 | 0 | 5 |
| use-subscription | 1 | 0 | 0 | 1 |
| use-sync-external-store | 3 | 0 | 0 | 3 |
| react-build | 2 | 1 | 0 | 1 |
| react-internals | 10 | 0 | 1 | 9 |
| test-renderer | 6 | 0 | 1 | 5 |

Regenerate this file with `bun run test:react:report --write` after the web and remaining runs. Use `--repository` when reporting a single `test:react:all` run.
