# Edge functions

Run on the live Supabase project for the phones, which need an answer in under a second while somebody is on the line.

- `phone-caller`: who is on the line, their account, a month of it, the apartments for rent, and what is texted or emailed to them. Every sentence comes from `lib/phone-account-core.ts`, tested by `npm run test:phone-account`.

- `phone-routing`: office hours, repairs taken by phone, what is emailed to an address on file for an address and apartment, where an unanswered manager call goes next, and Telebroad's call results. Its apartment rules are `lib/phone-repairs-core.ts`, tested by `npm run test:phone-repairs`.

Deploy `phone-caller` as one file, with the core inside and `fmtMoney` in place of the app's own:

    npx esbuild supabase/functions/phone-caller/index.ts --bundle --external:npm:* --format=esm --alias:@/components/ui/format=./supabase/functions/money.ts --outfile=index.js

The path key in its address is read from `phone_hook_config`, never written here.
