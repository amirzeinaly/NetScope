# Extensions

An extension is a JSON file that describes what to do. NetScope does not run foreign code, so an extension cannot open files, use the network or run commands. Install it under Settings, Extensions.

```json
{
  "id": "me.markdown-row", "name": "Markdown row", "version": "1.0.0", "description": "One table row per request.",
  "author": "Me", "minAppVersion": "1.3.0", "permissions": ["response.headers"],
  "entry": { "type": "exporter", "file": "requests.md", "header": "| URL | Status |\n|---|---|", "row": "| {{url}} | {{status}} |" }
}
```

| `entry.type` | Fields | Where |
|---|---|---|
| `formatter` | `sortKeys`, `dropNull`, `dropEmpty`, `indent` | Data tools |
| `decoder` | `encoding`: base64, hex, url, jwt | Data tools |
| `exporter` | `file`, `header`, `row` | Right-click on requests |
| `codeGenerator` | `file`, `template` | Generate code |
| `contextAction` | `template`, the result is copied | Right-click on a request |
| `analysis` | `when` (`field` with `above`, `below`, `equals` or `contains`), `message` | Insights |

Templates read `method`, `url`, `host`, `path`, `status`, `duration`, `size`, `startedAt`, `settings.*` and, with permission, `request.headers.*`, `request.body`, `response.headers.*`, `response.body`. Helpers: `{{url|csv}}`, `json`, `upper`, `lower`, `url`, `base64`, `kebab`.

Permissions: `request.headers`, `request.body`, `response.headers`, `response.body`, `sensitive`. Without `sensitive`, queries, cookies and tokens in headers are left out. Bodies are given as they are.

*Compact JSON* and *Requests as CSV* come with NetScope and are examples (`EXAMPLES` in `public/extensions.js`).
