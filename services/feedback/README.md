# Feedback service

A Cloudflare Worker behind the form at https://factoriato.com/feedback/. Each message becomes an issue in the
private repository `factoriato/feedback` (`FEEDBACK_REPO` in `wrangler.toml`), labelled with the app
(`heft`, `blipwave`, `landfall`, `other`) and the category (`feedback`, `feature`, `help`). Nobody needs a
personal email address: answer help requests by writing to the "Reply to" address in the issue.

## How the apps link here

The apps open `https://factoriato.com/feedback/?app=<app>&v=<version>&os=<os>&cat=<category>` from Settings and
the Help menu. Every parameter is optional; `app` and `cat` preselect the choices, `v` and `os` are added to the
issue.

## API

`POST /v1/feedback` with JSON:

| Field | |
|---|---|
| `app` | `heft`, `blipwave`, `landfall` or `other` |
| `category` | `feedback`, `feature` or `help` |
| `message` | 10 to 5000 characters |
| `email` | optional; required for `help` |
| `version`, `os` | optional, from the app's link (cut to 64 plain characters) |
| `website` | honeypot, must be empty |
| `elapsed` | milliseconds since the form was shown; under 3 s counts as a bot |

Bots get `200 {"ok":true}` and nothing is filed. Errors are `{"error": code, "message": text}` (shown as is by the
form). The message is put in a code fence in the issue, so Markdown, links and @mentions in it do nothing.
Logs carry the app, category and outcome only.

## Setup

1. The private repository `factoriato/feedback` exists (created 2026-12-24, labels for every app and category).
2. Create a fine-grained GitHub token: resource owner `factoriato`, only that repository, permission
   Issues: read and write. Then `npx wrangler secret put GITHUB_TOKEN`.
3. `npm install && npm test && npx wrangler deploy`.
4. On the server (done 2026-12-24), add to `/opt/projects/factoriato-website/default.conf` next to `/api/license/` and run deploy.sh:

```nginx
location /api/feedback/ {
    proxy_pass https://factoriato-feedback.factoriato-license.workers.dev/;
    proxy_ssl_server_name on;
    proxy_set_header Host factoriato-feedback.factoriato-license.workers.dev;
    proxy_set_header X-Client-IP $http_x_forwarded_for;
    proxy_connect_timeout 10s;
    proxy_read_timeout 30s;
    client_max_body_size 16k;
}
```

`X-Client-IP` carries Traefik's `X-Forwarded-For`, whose last entry is the visitor; the rate limit (10 messages
a minute) is counted per visitor instead of for the server's single address.

Watch the repository (or turn on issue notifications) to get an email from GitHub for each new message.
