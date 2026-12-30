/**
 * Adds Jest's fake timers to the runtime bundler's test runner, whose `jest`
 * object only has the `jest-mock` functions. The bundler is hosted by
 * CodeSandbox and pinned, so this runs in its window before the tests do.
 *
 * Three facts about that runner shape this file:
 * - It evaluates every test file first and then runs all the tests against one
 *   window, while Jest gives each file its own. `FileScope` restores that.
 * - Test files see a jsdom `window` and `global`, but a bare `setTimeout` is
 *   the bundler window's. One clock has to drive both.
 * - It times tests with `Date.now()`, which a test can fake.
 */
import { withGlobal } from "@sinonjs/fake-timers";

type Clock = ReturnType<ReturnType<typeof withGlobal>["install"]>;

interface FakeTimersConfig {
  now?: number | Date;
  doNotFake?: string[];
  advanceTimers?: boolean | number;
  timerLimit?: number;
  legacyFakeTimers?: boolean;
}

interface Hook {
  type: "beforeAll" | "afterAll" | "beforeEach" | "afterEach";
  fn: (...args: unknown[]) => unknown;
}

interface CircusTest {
  mode?: "skip" | "only" | null;
  startedAt: number | null;
  duration: number | null;
}

interface DescribeBlock {
  children: DescribeBlock[];
  hooks: Hook[];
  tests: CircusTest[];
}

interface CircusState {
  hasFocusedTests: boolean;
  rootDescribeBlock: DescribeBlock;
}

/** The timer APIs of the bundler's window and jsdom's, to put back later. */
type TimerGlobals = Array<{
  target: Window;
  name: string;
  descriptor: PropertyDescriptor | undefined;
}>;

/** What one test file did to the timers. */
interface FileScope {
  /** The fake timers the file asked for, or `null` for real timers. */
  config: FakeTimersConfig | null;
  clock: Clock | null;
  /** The globals from before the file first used fake timers. */
  realGlobals: TimerGlobals | null;
  /** The file's own globals, spies included, while another file runs. */
  ownGlobals: TimerGlobals | null;
  /** A file that defines no tests is a setup file, so it affects every file. */
  hasTests: boolean;
}

const createScope = (): FileScope => ({
  config: null,
  clock: null,
  realGlobals: null,
  ownGlobals: null,
  hasTests: false,
});

interface TestRun {
  root: DescribeBlock;
  /** The file that owns each top-level test, describe block, and hook. */
  owners: Map<CircusTest | DescribeBlock | Hook, FileScope>;
  /** What setup files asked for, which later files start from. */
  setupConfig: FakeTimersConfig | null;
}

type TestWindow = Window & {
  JSDOM?: { JSDOM: new (...args: unknown[]) => { window: Window } };
  __sandpackFakeTimers?: true;
  beforeAll: (fn: () => void) => void;
  afterAll: (fn: () => void) => void;
};

const testWindow = window as unknown as TestWindow;

const installFakeTimers = (): void => {
  const realNow = Date.now.bind(Date);
  const fakeTimers = withGlobal(window);
  const realSetTimeout = window.setTimeout;
  // Those two are on `process`, not `window`.
  const fakeable = Object.keys(fakeTimers.timers).filter(
    (name) => name !== "nextTick" && name !== "hrtime",
  );

  let jsdomWindow: Window | null = null;
  let scope = createScope();
  let run: TestRun | null = null;
  let inForeignHook = false;

  const captureGlobals = (): TimerGlobals =>
    [window, jsdomWindow].flatMap((target) =>
      target
        ? fakeable
            .filter((name) => name in target)
            .map((name) => ({
              target,
              name,
              descriptor: Object.getOwnPropertyDescriptor(target, name),
            }))
        : [],
    );

  const applyGlobals = (globals: TimerGlobals): void => {
    globals.forEach(({ target, name, descriptor }) => {
      if (descriptor) {
        Object.defineProperty(target, name, descriptor);
      } else {
        Reflect.deleteProperty(target, name);
      }
    });
  };

  /**
   * Makes jsdom's timers the bundler window's. Writes go through too, so
   * `jest.spyOn(global, "setTimeout")` also spies on the bare `setTimeout`.
   */
  const shareTimersWithJsdom = (target: Window): void => {
    fakeable
      .filter((name) => name in target)
      .forEach((name) => {
        Object.defineProperty(target, name, {
          configurable: true,
          enumerable: true,
          get: () => Reflect.get(window, name),
          set: (value) => Reflect.set(window, name, value),
        });
      });
  };

  const uninstall = (): void => {
    scope.clock?.uninstall();
    scope.clock = null;
  };

  const install = (config: FakeTimersConfig): void => {
    if (!scope.realGlobals) {
      scope.realGlobals = captureGlobals();
      if (jsdomWindow) {
        shareTimersWithJsdom(jsdomWindow);
      }
    }
    uninstall();
    const { advanceTimers, doNotFake = [], now, timerLimit } = config;
    scope.clock = fakeTimers.install({
      now: now ?? realNow(),
      loopLimit: timerLimit ?? 100_000,
      shouldAdvanceTime: Boolean(advanceTimers),
      advanceTimeDelta:
        typeof advanceTimers === "number" ? advanceTimers : undefined,
      shouldClearNativeTimers: true,
      toFake: fakeable.filter((name) => !doNotFake.includes(name)),
    } as Parameters<typeof fakeTimers.install>[0]);
  };

  const enter = (next: FileScope): void => {
    if (next === scope) {
      return;
    }
    if (scope.realGlobals) {
      scope.ownGlobals = captureGlobals();
      applyGlobals(scope.realGlobals);
    }
    scope = next;
    if (scope.ownGlobals) {
      applyGlobals(scope.ownGlobals);
    }
  };

  const leave = (): void => enter(createScope());

  const endRun = ({ owners }: TestRun): void => {
    new Set(owners.values()).forEach((owner) => {
      enter(owner);
      uninstall();
    });
    leave();
  };

  const withClock = <T>(fn: (clock: Clock) => T): T | undefined => {
    if (inForeignHook) {
      return undefined;
    }
    if (!scope.clock) {
      // eslint-disable-next-line no-console
      console.warn(
        "A function to advance timers was called but the timers APIs are not replaced with fake timers. Call `jest.useFakeTimers()` in this test file first.",
      );
      return undefined;
    }
    return fn(scope.clock);
  };

  const fakeTimersApi = {
    useFakeTimers(config: FakeTimersConfig | string = {}) {
      if (
        config === "legacy" ||
        (typeof config === "object" && config.legacyFakeTimers)
      ) {
        throw new Error(
          "Sandpack doesn't support legacy fake timers. Call `jest.useFakeTimers()` without the legacy option.",
        );
      }
      if (!inForeignHook) {
        scope.config = typeof config === "object" ? config : {};
        install(scope.config);
      }
      return this;
    },
    useRealTimers() {
      if (!inForeignHook) {
        scope.config = null;
        uninstall();
      }
      return this;
    },
    advanceTimersByTime: (ms: number): void => {
      withClock((c) => c.tick(ms));
    },
    advanceTimersByTimeAsync: async (ms: number): Promise<void> => {
      await withClock((c) => c.tickAsync(ms));
    },
    advanceTimersToNextTimer: (steps = 1): void => {
      withClock((c) => {
        for (let i = 0; i < steps && c.countTimers() > 0; i++) {
          c.next();
        }
      });
    },
    advanceTimersToNextTimerAsync: async (steps = 1): Promise<void> => {
      await withClock(async (c) => {
        for (let i = 0; i < steps && c.countTimers() > 0; i++) {
          await c.nextAsync();
        }
      });
    },
    advanceTimersToNextFrame: (): void => {
      withClock((c) => c.runToFrame());
    },
    runAllTimers: (): void => {
      withClock((c) => c.runAll());
    },
    runAllTimersAsync: async (): Promise<void> => {
      await withClock((c) => c.runAllAsync());
    },
    runOnlyPendingTimers: (): void => {
      withClock((c) => c.runToLast());
    },
    runOnlyPendingTimersAsync: async (): Promise<void> => {
      await withClock((c) => c.runToLastAsync());
    },
    runAllTicks: (): void => {
      withClock((c) => c.runMicrotasks());
    },
    clearAllTimers: (): void => {
      if (!inForeignHook) {
        scope.clock?.reset();
      }
    },
    setTimerTickMode(mode: Parameters<Clock["setTickMode"]>[0]) {
      withClock((c) => c.setTickMode(mode));
      return this;
    },
    getTimerCount: (): number => withClock((c) => c.countTimers()) ?? 0,
    setSystemTime: (now?: number | Date): void => {
      withClock((c) => {
        const time = now ?? realNow();
        // Files that inherit a setup file's timers start at this time.
        scope.config = { ...scope.config, now: time };
        c.setSystemTime(time);
      });
    },
    getRealSystemTime: realNow,
    now: (): number => scope.clock?.now ?? realNow(),
  };

  const getCircusState = (): CircusState => {
    const key = Object.getOwnPropertySymbols(window).find(
      ({ description }) => description === "JEST_STATE_SYMBOL",
    );
    return Reflect.get(window, key!);
  };

  /** Assigns the tests, blocks, and hooks added since the last call to `scope`. */
  const claimDefinitions = ({ root, owners }: TestRun): void => {
    const add = (item: CircusTest | DescribeBlock | Hook): boolean => {
      const isNew = !owners.has(item);
      if (isNew) {
        owners.set(item, scope);
      }
      return isNew;
    };
    const added = [...root.tests, ...root.children].filter(add);
    scope.hasTests ||= added.length > 0;
    root.hooks.forEach(add);
  };

  const wrapHook = (hook: Hook, around: (fn: () => unknown) => unknown) => {
    const { fn } = hook;
    if (typeof fn !== "function") {
      return;
    }
    hook.fn = function (...args) {
      return around(() => fn.apply(this, args));
    };
    // The runner passes a `done` callback only to a function that declares one.
    Object.defineProperty(hook.fn, "length", { value: fn.length });
  };

  const keepRealDuration = (test: CircusTest): void => {
    let startedAt: number | null = null;
    let duration: number | null = null;
    Object.defineProperties(test, {
      startedAt: {
        get: () => startedAt,
        set: () => {
          startedAt = realNow();
        },
      },
      duration: {
        get: () => duration,
        set: () => {
          duration = realNow() - startedAt!;
        },
      },
    });
  };

  const forEachTest = (
    block: DescribeBlock,
    visit: (test: CircusTest) => void,
  ): void => {
    block.tests.forEach(visit);
    block.children.forEach((child) => forEachTest(child, visit));
  };

  /** Runs once all files are evaluated, before any test or other hook. */
  const scopeTimersToFiles = (currentRun: TestRun): void => {
    claimDefinitions(currentRun);
    const { root, owners } = currentRun;
    const { hasFocusedTests } = getCircusState();

    forEachTest(root, keepRealDuration);

    const lastAfterAll = root.hooks
      .filter(({ type }) => type === "afterAll")
      .pop();
    root.hooks.forEach((hook) => {
      const owner = owners.get(hook)!;
      wrapHook(hook, (runHook) => {
        if (hook.type === "beforeAll") {
          enter(owner);
          return runHook();
        }
        if (hook.type === "afterAll") {
          enter(owner);
          try {
            return runHook();
          } finally {
            if (hook === lastAfterAll) {
              endRun(currentRun);
            }
          }
        }
        // The runner calls one file's top-level hooks for every file's tests.
        inForeignHook = owner.hasTests && owner !== scope;
        let result: unknown;
        try {
          result = runHook();
        } finally {
          inForeignHook = inForeignHook && result instanceof Promise;
        }
        return inForeignHook
          ? (result as Promise<unknown>).finally(() => {
              inForeignHook = false;
            })
          : result;
      });
    });

    const pendingRootTests = root.tests.filter(({ mode }) =>
      hasFocusedTests ? mode === "only" : mode !== "skip",
    );
    // The runner calls the `beforeEach` hooks of a block last to first, so this
    // one runs before the hooks that test files add.
    root.hooks.push({
      type: "beforeEach",
      fn: () => {
        const test = pendingRootTests.shift();
        if (test) {
          enter(owners.get(test)!);
        }
      },
    });
    root.children.forEach((block) => {
      block.hooks.unshift({
        type: "beforeAll",
        fn: () => enter(owners.get(block)!),
      });
    });
  };

  const beginFile = (): void => {
    const root = getCircusState().rootDescribeBlock;
    if (run?.root === root) {
      claimDefinitions(run);
      if (!scope.hasTests) {
        run.setupConfig = scope.config;
      }
    } else {
      const newRun: TestRun = { root, owners: new Map(), setupConfig: null };
      run = newRun;
      leave();
      testWindow.beforeAll(() => scopeTimersToFiles(newRun));
      // `scopeTimersToFiles` ends the run after the last of these hooks.
      testWindow.afterAll(() => undefined);
    }
    enter(createScope());
    if (run.setupConfig) {
      scope.config = run.setupConfig;
      install(run.setupConfig);
    }
  };

  /**
   * Calls `onAssign` each time the bundler assigns `window[name]`. The setter
   * is on the prototype because the bundler deletes the test globals from
   * `window` after each run.
   */
  const interceptGlobal = <T>(
    name: string,
    onAssign: (value: T) => void,
  ): void => {
    const assign = (value: T): void => {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get: () => value,
        set: assign,
      });
      onAssign(value);
    };
    Object.defineProperty(Window.prototype, name, {
      configurable: true,
      get: () => undefined,
      set: assign,
    });
  };

  // The bundler's console hook calls `setTimeout` for each log. Without this, a
  // log would add a fake timer and not show up until a test advances the time.
  const keepConsoleOnRealTimers = (): void => {
    Object.entries(console).forEach(([method, log]) => {
      if (typeof log !== "function") {
        return;
      }
      Reflect.set(console, method, (...args: unknown[]) => {
        const currentSetTimeout = window.setTimeout;
        if (currentSetTimeout === realSetTimeout) {
          return log.apply(console, args);
        }
        window.setTimeout = realSetTimeout;
        try {
          return log.apply(console, args);
        } finally {
          window.setTimeout = currentSetTimeout;
        }
      });
    });
  };

  keepConsoleOnRealTimers();

  interceptGlobal<NonNullable<TestWindow["JSDOM"]>>("JSDOM", (library) => {
    library.JSDOM = class extends library.JSDOM {
      constructor(...args: unknown[]) {
        super(...args);
        jsdomWindow = this.window;
      }
    };
  });

  // The bundler assigns `jest` just before it evaluates each test file.
  interceptGlobal<object>("jest", (jest) => {
    Object.assign(jest, fakeTimersApi);
    beginFile();
  });
};

if (!testWindow.__sandpackFakeTimers) {
  testWindow.__sandpackFakeTimers = true;
  installFakeTimers();
}
