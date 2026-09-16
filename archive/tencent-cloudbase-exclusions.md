# exclusions

- `cloudbase/functions/classdesk-api/index.js` — excluded: proved generated esbuild bundle; source entry is `server/start.ts`, output mapping is `package.json` -> `cloudbase/functions/classdesk-api/index.js`; `.gitignore` also excludes it.
- `node_modules/` — excluded dependency tree; not in the explicitly allowed candidate roots.
- `dist/` — excluded build output; not in the explicitly allowed candidate roots.
- `.wrangler/` — excluded local runtime/cache; not in the explicitly allowed candidate roots.
- `cloudbase/functions/classdesk-api/public/` — not treated as a deletion unit. Each ordinary file is included in the manifest as `保留待归档`: the brief-allowed inputs do not provide a deterministic mapping that reconstructs this directory, so no file is marked `可删除生成物`.
- Potential credentials/secrets: no candidate path matched secret-like filename rules; content was not printed or archived as a secret.
- Real student data: no separate real-data file was identified in the allowed candidate paths; test literals are retained as source/test content and are not treated as production records.

## Public file decisions

| Path | SHA-256 | Decision | Evidence |
| --- | --- | --- | --- |
| `cloudbase/functions/classdesk-api/public/.assetsignore` | `4f83140d5f4293ab55bd1207327e995c83258f1e7d3145b1b5d7a3d17fdfe0a7` | 保留待归档 | No allowed deterministic source/build mapping proves byte-identical reconstruction. |
| `cloudbase/functions/classdesk-api/public/assets/index-a_zpeYTP.js` | `67445881719a048399077c8221cd01a2b30d891543cebe9a884e3e8831377b78` | 保留待归档 | No allowed deterministic source/build mapping proves byte-identical reconstruction. |
| `cloudbase/functions/classdesk-api/public/assets/index-B290JwJv.css` | `d668a9d7ca1bdaaf74c2d7186cd059718bf7a0d85a4fab051a18d9927bb01958` | 保留待归档 | No allowed deterministic source/build mapping proves byte-identical reconstruction. |
| `cloudbase/functions/classdesk-api/public/assets/index.esm-CRfRmeu_.js` | `51348048760bb08889b3781ed80a1d26824ab41050cd3d7b445d603118f2fad8` | 保留待归档 | No allowed deterministic source/build mapping proves byte-identical reconstruction. |
| `cloudbase/functions/classdesk-api/public/index.html` | `687e077824375326da7c3c6c5c182ad12af76b8c3c85c0d50e5a0dd5913f9ce9` | 保留待归档 | No allowed deterministic source/build mapping proves byte-identical reconstruction. |
