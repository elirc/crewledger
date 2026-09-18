// A domain module may import another one only through its index file (ADR 1).
//   ok:     import { CatalogService } from '../catalog';
//   error:  import { CatalogRepository } from '../catalog/catalog.repository';
import { dirname, relative, resolve } from 'node:path';

const MODULES = /^(.*[\\/]apps[\\/]api[\\/]src[\\/]modules)[\\/]([^\\/]+)[\\/]/;

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      deep: "Import '{{target}}' through its index file, not '{{path}}'. See docs/adr/0001-modular-monolith.md.",
      platform: "Platform code must not depend on the '{{target}}' module.",
    },
  },
  create(context) {
    const file = context.filename;
    const own = MODULES.exec(file);
    const src = /^(.*[\\/]apps[\\/]api[\\/]src)[\\/]/.exec(file)?.[1];
    if (!src) return {};
    const modulesDir = resolve(src, 'modules');

    function check(node) {
      const path = node.source?.value;
      if (typeof path !== 'string' || !path.startsWith('.')) return;
      const inside = relative(modulesDir, resolve(dirname(file), path)).replaceAll('\\', '/');
      if (inside.startsWith('..') || inside === '') return;
      const [target, ...rest] = inside.split('/');
      if (own && target === own[2]) return;
      if (/[\\/]src[\\/]platform[\\/]/.test(file)) {
        context.report({ node, messageId: 'platform', data: { target } });
      } else if (own && rest.length > 0 && rest.join('/') !== 'index') {
        context.report({ node, messageId: 'deep', data: { target, path } });
      }
    }
    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
};
