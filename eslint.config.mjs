import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Money is calculated only with exact decimals, never with JavaScript numbers.
    files: ["src/lib/tax/calculate.ts", "src/lib/tax/money.ts", "src/lib/tax/advance.ts"],
    rules: {
      "no-restricted-globals": ["error", ...["Number", "Math", "parseFloat", "parseInt"].map((name) => ({ name, message: "Use D from money.ts." }))],
      "no-restricted-syntax": ["error",
        { selector: "BinaryExpression[operator=/^([-*\\/%]|\\*\\*)$/]", message: "Floating point is not allowed for money. Use D from money.ts." },
        { selector: "AssignmentExpression[operator=/^[-+*\\/%]=$/]", message: "Floating point is not allowed for money. Use D from money.ts." },
        { selector: "CallExpression[callee.property.name='toNumber']", message: "Keep money as a decimal." }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
