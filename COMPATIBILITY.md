# React 19.3.1 web compatibility

Rebit targets existing React web apps using the [Vite plugin](README.md#get-started). Keep React imports, JSX, component libraries, `@types/react` and `@types/react-dom`. Signals are optional. The runtime reports the reference React version. The Rebit package has its own version.

The reference is React and React DOM 19.3.1 at `61aa00df822d0eb76d0362eb8b6fdd3527693efe`. The [manifest](tests/upstream/manifest.json) pins the archive and checksum. The results below describe the pinned cases and fixtures. They cannot establish a percentage of application compatibility.

## Environments

| Path | Tested configuration | Requirements |
| --- | --- | --- |
| Vite development | Vite 8.4.4, automatic JSX, prebundling, refresh and SSR module loading | Replace the JSX plugin with `rebit()`. Keep TypeScript on standard React types |
| Production browser | Chromium 159, Firefox 162, WebKit 27.2 | WasmGC and WebAssembly JS string builtins. Serve the emitted Wasm file beside the JavaScript assets |
| Vite SSR and Node | Node 24.24.0, [packed TypeScript app](tests/installed.mjs), Node streams and Web Streams | Keep `rebitjs` installed beside the server bundle, including its Wasm asset. Set `NODE_ENV=production` for production Node rendering |

These are tested versions. Older engines have no fallback renderer. React Server Components, Flight, React Native, private React internals and the DevTools backend are outside this target.

## What the tests cover

| Area | Evidence | Limits |
| --- | --- | --- |
| Public API | [Entry point comparisons](tests/public-api.mjs) check the Vite alias for every React and React DOM code entry, named and default exports, element descriptors, refs, keys, wrappers, portals, Children and server cache behavior in both modes | Rebit also exports its two signal hooks |
| Development and profiling | StrictMode render and effect replay, refs, stacks, warnings, act, nested Profiler callbacks and shared commit times. In production, import roots from `react-dom/profiling` for timing | The base estimate includes the latest measured cost of memoized children. Times describe Rebit's renderer and will differ from React's |
| Reconciliation | [Lifecycle traces](tests/lifecycle.mjs) compare keyed moves, context, external stores, teardown, deferred values, optimistic actions, event closures and recovery | The reference uses React DOM in jsdom |
| Scheduling | [Shared scheduler](tests/scheduling.mjs) compares class and hook updates, interruption, rebasing and input priority in both modes. [Interruption tests](tests/interruption.mjs) also inspect intermediate DOM, refs, snapshots, stores, signal bindings and compiled lists | Upstream noop and test-renderer suites use other hosts. Only their adapted scenarios count as DOM coverage |
| Browser DOM | [Shared app](tests/compat.mjs) exercises events, forms, composition, selection, nested roots, portals, custom elements, SVG, MathML and resources on all three engines | The larger [browser suite](tests/browser.mjs) runs on Chromium |
| Server | [Stream tests](tests/streaming.mjs) exercise backpressure, cancellation, resume, CSP, stylesheets and hydration. Upstream Fizz suites cover string, static and streaming APIs | Stream instructions differ. Development errors may include server messages and stacks |
| Hydration | [Vite SSR](tests/vite-ssr.mjs) runs React and Rebit servers with both clients. It checks matching route markup, focus, selection, edits, shell clicks, streamed Suspense, node identity and recoverable errors | These fixtures cover ordinary routes and progressive reveal. They do not prove compatibility for every server instruction |
| Tooling | [Type fixtures](tests/signal-imports.mjs) cover generics, polymorphism, events, refs, async JSX and augmentation. [Fast Refresh](tests/refresh.mjs) retains counter state with templates on and off | Refresh covers named, default and memoized forward-ref components. Hook signature changes and mixed exports use Vite invalidation |
| Retention | [Node heap checks](tests/retention.mjs) run 30 mount or hydrate, update, suspend and unmount cycles. V8 reported 17 live WasmGC objects after each group of ten. No buttons, timers or subscriptions remained | This is a bounded regression check for the exercised tree |

## Ecosystem fixtures

The [browser application](tests/ecosystem.jsx) and [Testing Library application](tests/testing-library.jsx) run with React, Rebit with templates off, Rebit with templates on and React Compiler output on Rebit. The [runner](tests/ecosystem.mjs) also checks that Rebit builds exclude the React and React DOM runtimes. Package versions are pinned in [package.json](package.json) and [bun.lock](bun.lock).

| Library | Scenario |
| --- | --- |
| React Router 8.5.5 | Navigation, loaders, transitions and server-rendered links |
| TanStack Query 5.108.7 | Hydrated cache and async refetch |
| React Hook Form 7.93.0 | Registration, controlled input, validation and reset |
| Zustand 5.1.0 | External store updates |
| Redux Toolkit 2.16.0 and React Redux 9.3.1 | Selectors and batched updates |
| Radix Dialog 1.3.5 | Portal, dialog role, focus and Escape dismissal |
| Material UI 9.6.0 and Emotion 11.14.x | Theme context and inserted styles |
| Motion 15.0.3 | Animated dialog and unmount |
| React Testing Library 16.3.3 | Events, act, asynchronous assertions and cleanup |
| TanStack Table 9.3.1 and Virtual 3.15.3 | Row model and measured layout |

## Upstream results

The [original production audit](tests/upstream/RESULTS.md) and the two current web runs cover 161 suites. The bridge instantiates Rebit's release Wasm core and JavaScript for each Jest module registry. Development uses real console assertions and rejects unexpected diagnostics. Production uses a test-only scheduler helper because React's production API omits `act`.

| Build | Suites passed | Suites entirely skipped | Passed with Jest assertions | Passed without Jest assertions | Failed | Skipped |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Production | 150 | 11 | 3,575 | 370 | 0 | 470 |
| Development | 152 | 9 | 3,659 | 365 | 0 | 401 |

The two builds register different sets of tests. All 76 production skips gated on development passed in development. Of those, 73 had Jest assertions, two had explicit console assertions and one had no counted assertion.

| Reason for skipping | Production | Development |
| --- | ---: | ---: |
| Legacy API or root mode | 198 | 204 |
| Disabled feature flag | 106 | 107 |
| Environment or internal build | 75 | 75 |
| Requires development | 76 | 0 |
| Upstream TODO or explicit skip | 15 | 15 |

The 15 disabled upstream cases concern suspended fallback recovery, stylesheet errors, document singletons and externally normalized or split text. They remain unverified. No skipped case counts as a pass.

Of the 370 production passes without Jest assertions, 221 have explicit development console assertions, six have development Jest assertions, and 73 use the server integration helper without a counted assertion. Another 44 check for unexpected console output, 19 exercise execution without an exception, three cover termination or re-entry and one guards property writes. Three legacy context cases only ran in production.

The [suite inventory](tests/upstream/REVIEW.md) lists the evidence for each web suite and classifies 211 additional repository suites. Of these, 106 are outside the web target, 15 cover renderer-specific or excluded features, three require disabled features and 87 contain potentially relevant behavior. The [gap report generator](tests/upstream/gaps.mjs) maps those 87 to DOM fixtures for review. A mapping does not mean every case in the original suite was ported.

## Reproduce the release checks

Install MoonBit, Node, Bun and Chrome. Set `CHROME_PATH` when Chrome is outside the standard paths.

```sh
bun install --frozen-lockfile
node node_modules/playwright-core/cli.js install --with-deps firefox webkit
bun run test:release
```

[Pull requests](.github/workflows/compatibility.yml) run the local and integration suites. Scheduled runs also exercise the other engines, run both upstream audits and save the reports. [Publishing](.github/workflows/publish.yml) requires the full release checks.

To run just the upstream audit after installing dependencies, run the following commands.

```sh
bun run test:react:web
bun run test:react:dev
node tests/upstream/gaps.mjs --development
```

Inspect the suite logs and Jest JSON in `.bench/upstream/web` and `.bench/upstream-dev/web`. The generated `.bench/upstream/web/gaps.json` lists individual skipped and unasserted cases, development outcomes, failures and excluded suites. [Coverage fingerprints](tests/upstream/coverage.json) detect changes in the reviewed cases, including equal-count substitutions. After reviewing a new pin, use `node tests/upstream/gaps.mjs --development --record` to update them.

## Performance

After the release checks passed, we compared the production builds with commit `5923919` on Chromium 159. Each run warmed all four builds, then measured eight rounds in two balanced rotations. Each number below is the median total in milliseconds for the same 12 tasks. Lower is better. The two runs are shown separately because CPU frequency and layout time varied substantially. All rounds are included.

| Build and metric | First baseline | First candidate | Change | Second baseline | Second candidate | Change |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Signals scripting | 433.23 | 374.87 | −13.47% | 301.35 | 281.85 | −6.47% |
| Signals through paint | 2,314.17 | 2,531.49 | +9.39% | 1,837.76 | 1,814.81 | −1.25% |
| JSX scripting | 443.50 | 442.58 | −0.21% | 277.42 | 287.83 | +3.75% |
| JSX through paint | 2,514.32 | 2,347.96 | −6.62% | 2,056.14 | 1,884.34 | −8.36% |

Signals through paint crossed the 5% threshold in the first run. Its two rotations differed by +33.68% and −13.55%. The comparison did not reproduce that overall slowdown in the second run.

Six task metrics slowed by more than 5% in both full runs. We repeated each interaction 32 times per build on warmed pages, then repeated that experiment. The table shows changes in median time against the baseline. A positive value means slower.

| Interaction | Full 1 | Full 2 | Focused 1 | Focused 2 |
| --- | ---: | ---: | ---: | ---: |
| Signals create 1,000 rows, scripting | +75.54% | +5.27% | +4.70% | −15.20% |
| Signals remove a row, through paint | +9.48% | +5.18% | +1.22% | +0.86% |
| JSX replace 1,000 rows, scripting | +26.16% | +17.42% | −9.32% | +8.42% |
| JSX replace 1,000 rows, through paint | +14.34% | +8.44% | −1.33% | +9.38% |
| JSX select a row, scripting | +150.70% | +24.21% | +62.92% | −6.02% |
| JSX update one counter, scripting | +44.55% | +13.97% | +4.24% | +16.36% |

These are performance risks for individual interactions. None exceeded 5% in all four comparisons. In the second focused run, JSX replacement took 96.17 ms through paint versus 87.93 ms. Median layout time rose from 54.82 to 60.45 ms with the same 6,000 styled elements and 9,006 dirty objects. JSX selection took 0.96 versus 0.59 ms of scripting in the first focused run and 0.52 versus 0.55 ms in the second. The traces do not isolate a consistent cause. Retest these interactions on release hardware before claiming a speedup.

Run the [full comparison](scripts/compat-benchmark.mjs) after `bun run test:release`. The [focused check](scripts/compat-interactions.mjs) reuses the same built assets. The two scripts write raw samples to `.bench/compat-perf.json` and `.bench/compat-interactions.json`. Save those files before repeating the run.

```sh
node scripts/compat-benchmark.mjs
node scripts/compat-interactions.mjs
```
