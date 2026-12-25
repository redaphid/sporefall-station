import js from '@eslint/js'
import tseslint from 'typescript-eslint'

// #190: each engine rounds a power its own way, so two phones could resolve one
// gun to two answers.
const NO_POW = 'Engines disagree on the last digits of Math.pow and **. Use powInt() from src/game/simMath.ts.'

// #193: the same for these. The first three have a twin that gives one answer; the
// rest have no caller in the sim, and would need one first.
const ONE_ANSWER = ['sin', 'cos', 'atan2']
const NO_ANSWER = ['tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'exp', 'expm1', 'log', 'log1p', 'log2', 'log10', 'cbrt', 'hypot']

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // #9: a value whose truthiness answers the wrong question (an always-truthy
    // result object, a comparison that cannot fail). `warn` until the backlog is
    // cleared, then `error`. Check each hit before deleting a guard: TypeScript
    // cannot see a value change across a call or an `await`, or a browser that
    // lacks an API, so some guards it calls unnecessary are needed.
    files: ['src/**/*.ts'],
    languageOptions: { parserOptions: { project: './tsconfig.lint.json', tsconfigRootDir: import.meta.dirname } },
    rules: { '@typescript-eslint/no-unnecessary-condition': 'warn' },
  },
  {
    // The Worker is a separate program (workerd types, no DOM).
    files: ['src/worker/**/*.ts'],
    languageOptions: { parserOptions: { project: './tsconfig.worker.lint.json' } },
  },
  {
    files: ['src/game/**/*.ts'],
    ignores: ['src/game/**/*.test.ts'],
    rules: {
      // The sim must stay pure: no rendering, DOM, networking, or wall-clock/random deps.
      'no-restricted-imports': ['error', {
        patterns: [
          { group: ['**/render/**', '**/input/**', '**/ui/**', '**/net/**', 'pixi.js'], message: 'src/game is the pure sim — it must not import render/input/ui/net or pixi.' },
        ],
      }],
      'no-restricted-globals': ['error',
        { name: 'Date', message: 'No wall-clock in the sim. Ticks only.' },
      ],
      'no-restricted-properties': ['error',
        { object: 'Math', property: 'random', message: 'Use the seeded Rng from rng.ts.' },
        { object: 'Date', property: 'now', message: 'No wall-clock in the sim. Ticks only.' },
        { object: 'Math', property: 'pow', message: NO_POW },
        ...ONE_ANSWER.map((property) => ({ object: 'Math', property, message: `Engines disagree on the last digit of Math.${property}. Use ${property}() from src/game/simTrig.ts.` })),
        ...NO_ANSWER.map((property) => ({ object: 'Math', property, message: `Engines may disagree on the last digits of Math.${property}. Write it from + - * / and Math.sqrt, beside src/game/simTrig.ts or simMath.ts.` })),
      ],
      // Regen and dormancy read `health.lastHurtTick`. A site that takes hp by
      // hand skips it, as the damage-over-time tick did (#130). Each selector
      // matches both `x.hp` and `x['hp']`.
      'no-restricted-syntax': ['error', ...[
        "AssignmentExpression[operator='-='] > MemberExpression.left:matches([property.name='hp'], [property.value='hp'])",
        "AssignmentExpression[operator='+='][right.operator='-'] > MemberExpression.left:matches([property.name='hp'], [property.value='hp'])",
        "AssignmentExpression[operator='=']:matches([left.property.name='hp'], [left.property.value='hp']) > BinaryExpression.right[operator='-']",
        "AssignmentExpression[operator='=']:matches([left.property.name='hp'], [left.property.value='hp']) > CallExpression.right BinaryExpression[operator='-']",
        "UpdateExpression[operator='--'] > MemberExpression.argument:matches([property.name='hp'], [property.value='hp'])",
        "CallExpression[callee.object.name='Object'][callee.property.name='assign'] Property:matches([key.name='hp'], [key.value='hp']) > BinaryExpression.value[operator='-']",
      ].map((selector) => ({ selector, message: 'Take hp with combat.hurt(), which records the hurt.' })),
        { selector: "BinaryExpression[operator='**']", message: NO_POW },
        { selector: "AssignmentExpression[operator='**=']", message: NO_POW },
        { selector: "MemberExpression[property.name='localeCompare']", message: "localeCompare sorts by the phone's language. Use compareIds() from src/game/simMath.ts." },
      ],
    },
  },
  {
    // #15: joining used to build its own BroadcastChannel here as a silent
    // fallback, which reaches no phone. Every join transport comes from
    // openJoinTransport (src/app/openJoinTransport.ts), where it is tested.
    // src/game is left out: a later no-restricted-syntax replaces an earlier
    // one, which would switch off the sim's hp rule above.
    files: ['src/**/*.ts'],
    ignores: ['src/game/**', 'src/app/openJoinTransport.ts', '**/*.test.ts'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: "NewExpression[callee.name='BroadcastChannelTransport'][arguments.0.value='client']",
        message: 'Open join transports with openJoinTransport (src/app/openJoinTransport.ts), never a BroadcastChannel directly.',
      }],
    },
  },
)
