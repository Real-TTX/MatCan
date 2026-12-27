# The interface for programs on other devices

MatCan for Windows and macOS (`MatCanDesktop`) works with the designs of a MatCan server through this interface. The pages have their own endpoints (`Endpoints/Api.cs`), which change with
them; **here a path, a field or a word is only ever added**, never renamed or removed, because a program that is installed somewhere does not change with the server. Code:
`Endpoints/AppEndpoints.cs`, `Services/Auth/DeviceStore.cs`, `Services/Auth/AppWindow.cs`; tests: `tests/MatCan.Tests/Integration/DeviceTests.cs`.

## Signing in

The device sign-in of MatPlatform (RFC 8628 in short), the same in every app of the family:

1. `POST /api/apps/v1/device/start` `{ client: "matcan-desktop", deviceName }` → `{ deviceCode, userCode, verificationUrl, interval, expiresIn }`.
2. The program shows `userCode` and opens `verificationUrl` (`/Account/Devices?code=…`) in the browser. The person signs in as always (password, second factor), compares the code and allows it.
3. `POST /api/apps/v1/device/poll` `{ deviceCode }` → 202 until somebody has decided, then once 200 `{ token, accountName }`; 403 refused, 410 expired.

The key (`mdk_…`) goes into `Authorization: Bearer …`. The server keeps only its hash (`UserDevice`). It is good **below `/api/apps` and nowhere else**, has no expiry and ends when

- the person disconnects the program (Konto → Sicherheit → Verbundene Programme) or signs out in it (`POST /api/apps/v1/device/logout`),
- every other session of the person is ended ("Alle anderen abmelden", a new password, a reset by an administrator),
- the account is switched off or deleted.

An answer of 401 always means: connect again.

## Calls

All below `/api/apps/v1`, JSON in camelCase, fields without a value are left out, times in UTC. Something that does not work answers `{ message, field? }` with a German sentence that can be
shown: 400 (not possible like this), 403 (seen, but not allowed), 404 (not there, or not for this person).

| Call | Answer |
| --- | --- |
| `GET /capabilities` | `{ product, version, can: [...], accountName, maxImportBytes }`; a program hides what is not in `can` |
| `GET /places` | `{ places: [{ id, kind: personal\|team, name, color, canCreate }] }`, the personal area first |
| `GET /designs?scope=space\|shared\|recent\|trash&spaceId&folderId&q&sort=updated\|name&offset&limit` | `{ folder?: { id, name, spaceId, way, canCreate }, items: [...], total }`; with `q` through all folders, designs only; without `spaceId` the personal area |
| `GET /designs/{id}/picture` | the preview (PNG), `ETag` = `picture` of the item; 404 without one |
| `POST /designs/{id}/picture`, body = a PNG up to 2 MB | 204; for a design that was imported and has no preview yet |
| `POST /designs` `{ format }` or `{ width, height, unit }`, `name?, spaceId?, folderId?` | 201 `{ id, name }`; an empty design is in no list until something is drawn |
| `POST /designs/import?spaceId&folderId`, body = the file (`.dtx.json`) | 201 `{ id, name, warnings }` |
| `GET /designs/{id}/export` | the file with its pictures and fonts |
| `POST /designs/{id}/rename` `{ name }` | `{ id, name }` |
| `POST /designs/{id}/duplicate` | 201 `{ id, name }` |
| `POST /designs/trash`, `POST /designs/restore` `{ ids }` | 204 |
| `POST /browser` | 204 and a session cookie for the window of the program (below) |

An item: `{ kind: folder|design, id, name, changed, trashed?, spaceId, spaceName, owner, color?, width?, height?, unit?, picture?, canEdit, canManage }`.

## The editor in the window of a program

There is one editor, the page `/Designs/{id}/Designer`. A program shows it in the browser of the system and gets its session with `POST /browser`: a normal `.MatCan` cookie of 24 hours whose
session belongs to the device (`UserSession.UserDeviceId`, claim `AppClaims.Device`). It ends with the device, a new one replaces it, and it is not listed as a signed-in browser.

- Such a session **opens nothing of the account and the administration** (`AppWindow.IsClosed`: `/Account`, `/Admin`, `/api/admin` answer 403) and cannot allow another device. A new page of that
  kind belongs below these paths or into that list.
- `_Designer.cshtml` and `_Print.cshtml` then load `/app/desktop.css` and `/app/desktop.js`. **This server has no such files**: the program answers them itself (it stands between the browser
  view and the server) and turns saving, printing, picking files and the way back into calls to itself. They come after `matui.js` and before everything else of the page. What the script tells the page and hears from it: `docs/HOST.md`.
- `<html>` has `data-density="compact"` and no `data-look` there: the colours and sizes of a program (MatDesktop), not those of the website. No service worker, and `data-origin` on `<html>` has the address of this server, because the page itself is loaded from an address of the program (`share.js` builds links with it).
- The header `X-MatCan-Theme: light|dark` sets the theme of the page: the program decides, not the account.
