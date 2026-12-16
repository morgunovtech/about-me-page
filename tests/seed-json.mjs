import { registerHooks } from 'node:module';

// Pages bundles Functions with wrangler 3, whose esbuild rejects import
// attributes, so content.js imports the seed JSON without one. Node needs
// `type: json`: add it here, before the handlers are loaded.
registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    if (!resolved.url.endsWith('.json')) return resolved;
    return { ...resolved, importAttributes: { ...context.importAttributes, type: 'json' } };
  },
});
