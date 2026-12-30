# getinfrared

infrared is stack monitoring that runs in your own Cloudflare account. Its main interface is a live
map of each project, from commit and CI to deploy, runtime and live address, with each address
checked every minute.

This package holds the Workers, the web app, the D1 migrations and the `infrared` command. An
install depends on it, and `npm create infrared` starts one.

## Install

You need a Cloudflare account on Workers Paid with a domain on it, Cloudflare Zero Trust, a
[Resend](https://resend.com) account for alert email, and Node.js 22.12 or later.

```sh
npm create infrared my-infrared
cd my-infrared
npm install
npx wrangler login
npx infrared setup
```

[The install guide](https://infrared.harrisonjennings.au/docs/install/) covers each step.

## Links

- [Documentation](https://infrared.harrisonjennings.au/docs/)
- [Demo](https://infrared.harrisonjennings.au/demo/)
- [Changelog](https://github.com/harrison-jennings/infrared/blob/main/CHANGELOG.md)
- [Source and issues](https://github.com/harrison-jennings/infrared)

## Licence

MIT
