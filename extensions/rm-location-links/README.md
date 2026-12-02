# Nova – Rent Manager Location Links

Makes portal links open the tenant in the correct Rent Manager location.

## Link format

```
https://redev.rmx.rentmanager.com/#/tenants/{TenantID}/details?novaLoc={LocationID}
```

| LocationID | Location |
|---|---|
| 1 | Tucker Pond |
| 3 | Nova South |
| 12 | Carriage - Regency |
| 14 | Hartford Towers |
| 15 | Marshall/Orange/Carpenter/Imlay/Maple/Laurel |
| 16 | Garden |
| 17 | SBM Portfolio |

TenantIDs are only unique within a location, so the portal must store each tenant's LocationID with its TenantID.

## What it does

1. Reads `novaLoc` from the link.
2. Asks Rent Manager which location the session is in.
3. If it's a different location, it switches location (the same call Rent Manager's own Change Location dialog makes), clears Rent Manager's cached data, and reloads the tenant.
4. If it's already the right location, it just removes `novaLoc` from the address bar.
5. If the user isn't logged in, Rent Manager shows its login page, and the link completes after login.
6. If the user has no access to that location, a red banner says so.

## Install (one computer, for testing)

1. Unzip the folder.
2. Chrome → `chrome://extensions` → turn on **Developer mode** (top right).
3. **Load unpacked** → choose the unzipped folder.

## Roll out to staff

Use the Google Workspace Admin console (Devices → Chrome → Apps & extensions) to force-install it on staff Chrome browsers. The simplest source is a private Chrome Web Store listing visible only to novamanage.com. Publishing needs a Chrome Web Store developer account, which has a one-time registration fee.
