import { officialPackageRoot, openInstall } from './install.mjs';

const REQUIREMENTS = [
  {
    package: 'dsh-session-query',
    file: 'lib/index.js',
    methods: ['listSessions', 'readSession', 'filterEvents'],
  },
  {
    package: 'dsh-session-projection-cache',
    file: 'lib/index.js',
    methods: ['cachedSnapshot'],
  },
  {
    package: 'dsh-client-connection',
    file: 'lib/index.js',
    methods: ['assertFetchRoute'],
  },
  {
    package: 'dsh-client-ui-sidebar',
    file: 'lib/client.js',
    methods: ['sidebar.panellist', 'selectPanel', 'slots.inject', 'slots.register'],
  },
];

function readVersion(source) {
  const raw = source.read('package.json');
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw.toString('utf8')).version;
  } catch {
    return undefined;
  }
}

export function checkCompatibility({ app } = {}) {
  const source = openInstall(app);
  try {
    const checks = [];
    const root = officialPackageRoot(source);
    if (root === null) {
      checks.push({
        id: 'official-packages',
        ok: false,
        message: '找不到 @deepseek-ai/* 官方包目录',
      });
    } else {
      for (const requirement of REQUIREMENTS) {
        const relative = `${root}@deepseek-ai/${requirement.package}/${requirement.file}`;
        const text = source.read(relative)?.toString('utf8');
        for (const method of requirement.methods) {
          const id = `${requirement.package.replace(/^dsh-(?:client-ui-)?/, '')}.${method}`;
          const ok = text?.includes(method) === true;
          checks.push({
            id,
            ok,
            message: ok ? `${requirement.package} 支持 ${method}` : `${requirement.package} 缺少 ${method}（${requirement.file}）`,
          });
        }
      }
    }

    return {
      ok: checks.every((check) => check.ok),
      install: source.path,
      format: source.kind,
      version: readVersion(source),
      checks,
    };
  } finally {
    source.close();
  }
}
