# Rent Manager Web API: what we know

This is the shared reference for every session that reads or writes Rent Manager. Read it before you call an endpoint the portal hasn't used yet, and add to it whenever you learn something by trying. Write down what was tried, in which location and on what date, so the next session doesn't have to try it again on live books.

Rent Manager's own guides (the *Quick Start* and *Overview*, version 12.2611) were given to us on Dec 29 2026. They are copyrighted and must not be copied into this public repository, so this page gives their points in our own words. The guides explain how the API works in general; they don't list each endpoint's fields. The per-endpoint help (`/Help/Resource/<Name>`) needs a sign-in to Rent Manager's help site, which the portal's API login doesn't give. Ask the owner for a page from there, or ask Rent Manager API Support (ticket 2762642 is how we learned about the SSN endpoints).

## How the API works (from Rent Manager's guides)

- **Each location is its own database.** Sign-in (`POST /Authentication/AuthorizeUser`, with user name, password and LocationID) returns a token that is sent as `X-RM12Api-ApiToken`. It lasts 24 hours, or 15 minutes without use. `lib/rm-client.ts` handles this; never carry an ID from one location to another.
- **Three kinds of resource:**
  - **Collection** (`/Bills`): GET lists records; POST takes a *list* and creates them (or saves records that carry their ID); DELETE takes a list of IDs.
  - **Instance** (`/Bills/{id}`): GET reads one record; POST updates it; DELETE removes it.
  - **Action** (`/PurchaseOrders/{id}/Receive`): POST only. It does a piece of work, may take a body, and answers with a status code.
- **Partial updates:** a POST to an instance should be able to carry only the fields that change, plus `UpdateDate` exactly as it was read (concurrency is always on). A collection POST, on the other hand, acts as a full save: see the Bills facts below.
- **Query string:** `fields`, `embeds`, `filters` (`Field,op,value`, several joined by `;`), `pagenumber`/`pagesize` (at most 1,000 a page), `orderby` (partly supported; DESC is ignored in practice), `nocontent`, and `saveOptions` (for example the hard-close override after a 412).
  - Filter operators: `eq ne gt ge lt le bt ct sw ew in ni hv`, plus `gen gtn len ltn`, the "or null" versions.
  - A field you embed must also be listed in `fields`.
- **Linked data** comes back as an `ApiUri`. It is ignored on POST unless it is marked *atomic create*.
- **Status codes:**
  - 200, 201, 204, and 206 for a partial page (with `Link` and `X-Total-Results` headers).
  - 400 bad input; 401 not signed in; 403 not allowed; 404 not found, or not visible to this user.
  - 405 wrong method: a 405 on GET means the resource exists and takes POST only.
  - 409 duplicate, or the record changed since it was read.
  - 412 the request needs an override (`saveOptions`).
  - 429 rate limit (500 calls a window); 500 server error, with an ErrorModel holding `DeveloperMessage`.
- **Permissions** are the API user's own Rent Manager permissions, in that location.

## Facts learned by trying (location 3, Nova South, unless noted)

### Purchase orders
- **Create** with `POST PurchaseOrders`:
  - Body: `VendorID`, `RequestUserID` (a Rent Manager user; without it, HTTP 500 "Unable to find the specified request user"), `Description`, and `PurchaseOrderDetails` (`PropertyID`, `InventoryItemID`, `Quantity`, `Cost`, `Comment`).
  - It is created Pending. Approval shows as `ApprovedByUserID` / `ApprovedDate`, and `StatusMessage` becomes "Approved".
- **Closing:** a PO closes itself ("Fulfilled - Closed", `IsClosed`) once it is approved, fully received (each detail's `QuantityReceived`) and billed (`BilledQuantity`, plus the PO's `BillID`).
- **Endpoints that exist** (GET answers 405, so they take POST):
  - `PurchaseOrders/{id}/Approve`
  - `PurchaseOrders/{id}/Receive`
  - `PurchaseOrders/{id}/Close`
  - Their bodies are **not known yet**. Don't guess on live books; get the help page first.
  - **`POST PurchaseOrders/{id}/Receive` with an empty body `{}` receives every line in full.** It set each detail's `QuantityReceived` to its `Quantity` and the PO to "Fulfilled" (NS69, Dec 29 2026, sent as a probe; the appliances hadn't arrived). Never send it to find out what it expects.
  - `Receive` only works on a Pending or Approved order. On a Fulfilled one it refuses: "Could not fulfill purchase order: The purchase order must be in the Pending or Approved state" (NS69, sent with `{"BillID": 13940}`, nothing changed). So in Rent Manager's terms, receiving is fulfilling.
  - `PurchaseOrders/{id}/Reopen` also exists (GET answers 405); its body is unknown.
  - These don't exist (404): `Unreceive`, `UndoReceive`, `ReverseReceive`, `Unapprove`, `Cancel`, `Fulfill`, `LinkBill`, `ConvertToBill`, `CreateBills`, `ReceiveAndBill`.
- **`PurchaseOrders/{id}/Bills`** (GET) lists the PO's bills (it answers 500 "Input string was not in a correct format" when there is none). POST to it is refused (405); so is POST to `Bills/{id}/PurchaseOrder`.
- `PurchaseOrders/{id}/Bill` (GET) lists the PO's bill; it is empty when there is none. `PurchaseOrders/{id}/CreateBill` doesn't exist.

### Bills
- **Create** with `POST Bills`:
  - `AccountType: 'Vendor'` is required. Without it you get HTTP 500 "Can't post to this account type".
  - `Reference` is the bill's **invoice number** field.
  - Also: `AccountID`, `TransactionDate`, `PostDate`, `DueDate`, `Comment`, optional `BankID`, and `BillDetails` (`PropertyID`, `GLAccountID`, `Amount`, `Comment`, `SortOrder`).
- **Linking to a PO:**
  - A bill the office makes from a PO shows `PurchaseOrderID` on the bill and `BillID` on the PO (Bill 13836 ↔ PO 73).
  - **`PurchaseOrderID` sent when the bill is created is ignored** (Bill 13940, Dec 29 2026: it saved as -1). It is also ignored on a full save of the bill, and the PO's `BillID` is ignored on a full save of the PO: both are read-only.
  - The office's link was made from the PO: bill 13836 was entered on Dec 3, before its PO, and was not touched again, while PO 73 was approved, received and given its `BillID` together on Dec 24. So the link is most likely set by the PO's receive step in Rent Manager, with the bill chosen there. How the API does it is still open.
- **`GET Bills/{id}` can answer 404** for a bill that exists (13940). Read a single bill with `GET Bills?filters=ID,eq,{id}`.
- **Changing one field of a bill:** a collection POST with an ID (`POST Bills` with `[{ID, ...}]`) is a full save, not a partial one.
  - It refused "A valid bill date must be set" when sent with only a few fields, and it would replace whatever you leave out.
  - It worked when sent with the whole record as read (every field, each detail with its `BillDetailID`) plus the record's `ConcurrencyID`. Without `ConcurrencyID` it answers "Unable to update the record. Reload the data". This is how bill 13940's `Reference` was set (Dec 29 2026).
- **Reading a whole record:** a plain GET leaves out fields holding their default (-1, empty, false). Name them in `fields` to see them, for example `PurchaseOrderID` on a bill or `BillID` on a PO. A name Rent Manager doesn't know is dropped without an error, which makes `fields` a safe way to test whether a field exists. An unknown `embeds` name answers 404 "The given key was not present in the dictionary".
- **Files:**
  - `POST Bills/{id}/UploadAttachment` (multipart, field `file`) attaches a file; the uploaded file name becomes its name in Rent Manager.
  - `GET Bills/{id}/Attachments` lists them, each with a `File.DownloadURL`.

### Other endpoints the portal relies on
- SSN: `GET Contacts/{ContactID}/RetrieveUnmaskedSSN` (CLAUDE.md, and ARCHITECTURE.md "SSN and date of birth for the attorney").
- A history note's files: `embeds=HistoryAttachments.File` (CLAUDE.md; `lib/rm-history-files.ts`).
- Inventory items: `POST InventoryItems` (`lib/inventory-office.ts`, `addApplianceItem`).
- What the portal may write at all is the allowlist in `lib/rm-client.ts`.
