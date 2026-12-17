import tseslint from "typescript-eslint";

export default [
  { ignores: [".skills/**", "dist/**", ".preview-dist/**", "data/**"] },
  ...tseslint.configs.recommended,
];
