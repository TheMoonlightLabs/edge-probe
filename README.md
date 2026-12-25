# edge-probe

Zero-dependency Node.js 22 CLI, Cloudflare Worker, and Web Inspector for probing HTTP/JSON endpoints, checking CORS/security headers, and validating JSON response contracts.

## Features
- **SSRF-safe URL validation**: Blocks localhost, loopback, and private IPv4 ranges by default.
- **JSON Contract Validator**: Supports `type`, `required`, `properties`, `items`, `enum`, `minLength`, `maxLength`, `minimum`, `maximum`, and `pattern`.
- **Header & Latency Inspection**: Measures response latency and inspects CORS + security headers.
- **Cloudflare Worker**: `POST /probe` endpoint for remote probing from CI or browser tools.

## CLI Usage
```bash
node src/cli.js https://api.github.com --expect-status 200 --check-cors --json
```

## Run Tests
```bash
node --test test/*.test.js
```
