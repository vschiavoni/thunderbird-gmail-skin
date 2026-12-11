const {writeFile} = require('node:fs/promises');
const path = require('node:path');

module.exports = function agentIndex() {
  let docs;
  return {
    name: 'thunder-g-agent-index',
    allContentLoaded({allContent}) {
      const {loadedVersions} = allContent['docusaurus-plugin-content-docs'].default;
      docs = loadedVersions.find(version => version.versionName === 'current').docs;
    },
    async postBuild({siteConfig, outDir}) {
      if (siteConfig.noIndex) return;
      const sections = new Map([
        ['Start here', []],
        ['Guides', []],
        ['Reference', []],
      ]);
      for (const doc of docs) {
        if (doc.unlisted || doc.draft) continue;
        const section = ['index', 'README', 'guides/getting-started', 'guides/faq'].includes(doc.id)
          ? 'Start here' : doc.id.startsWith('guides/') ? 'Guides' : 'Reference';
        sections.get(section).push(doc);
      }
      const lines = [
        '# Thunder-G documentation',
        '',
        '> Thunder-G is an open-source Thunderbird extension developed by vschiavoni. The project is independent and unaffiliated with Google. It brings a Gmail-style inbox to your existing mail accounts. Its optional conversation reader and in-window composer are experimental.',
        '',
        'These docs may include unreleased changes. Consult the release notes for a specific package and the Developer Guide for manual compatibility checks.',
      ];
      for (const [heading, items] of sections) {
        lines.push('', `## ${heading}`, '');
        for (const doc of items.sort((a, b) => a.title.localeCompare(b.title, 'en'))) {
          const url = new URL(doc.permalink, siteConfig.url);
          lines.push(`- [${doc.title}](${url.href}): ${doc.description}`);
        }
      }
      await writeFile(path.join(outDir, 'llms.txt'), lines.join('\n') + '\n');
    },
  };
};
