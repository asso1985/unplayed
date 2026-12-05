// Which lenses exist, when each one applies, and which model it runs on.
// A lens with `paths` only runs when the PR touches at least one matching path.
export const LENSES = {
  logic: {
    title: 'Logic & correctness',
    model: 'sonnet',
  },
  security: {
    title: 'Security & privacy',
    model: 'opus',
    paths: [/^server\//, /^client\/src\/lib\//, /^client\/public\/service-worker\.js$/, /^package\.json$/],
  },
  pwa: {
    title: 'Client & PWA',
    model: 'sonnet',
    paths: [/^client\//],
  },
};

// CLI helper: `node lens-config.mjs model <lens>`
if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, lens] = process.argv.slice(2);
  if (cmd === 'model') console.log(LENSES[lens]?.model ?? 'sonnet');
}
